import type { ServiceError } from '@grpc/grpc-js';
import { HTTP_DE, reservar } from './grpc';
import express, {Request, Response} from "express";
import {randomUUID} from "node:crypto"; // ES PARA GENERAR VALORES ALEATOREOS
import {contarPrimos} from "./calculo"; ///
import {Worker} from "node:worker_threads"; // importar el uso de lworker 
import path from "node:path"
import { contarPrimosEnPool, estadoPool, PoolLleno } from "./pool";
import { estadoMetricas, medirRutas } from "./metricas";

const PORT= Number(process.env.PORT?? 3000);
const INVENTARIO_URL= process.env.INVENTARIO_URL ?? "http://localhost:3001";
const TIMEOUT_MS = Number(process.env.TIMEOUT_MS ?? 2000);
const REPORTE_N =Number(process.env.REPORTE_N?? 8_000_000)


interface Pedido {
    id: string;
    sku: string;
    cantidad: number;
    creadoEn: string;
}

const pedidosPorClave = new Map<string, Pedido>();
const clavesEnCurso = new Set<string>();
const app= express();
app.use(express.json());
app.use(medirRutas);

app.get("/metricas", (_req: Request, res: Response) => {
    res.json({ ...estadoMetricas(), pool: estadoPool() });
});

// consulta salud del servicio
app.get ("/health",(_req: Request, res: Response) =>{

    res.json({status:"ok",servicio: "pedidos"});
});

app.get("/health/ready", async (_req: Request, res: Response) => {
    const inicio = performance.now();
    try {
        const inventario = await fetch(`${INVENTARIO_URL}/health`, {
            signal: AbortSignal.timeout(1000),
        });
        const ms = Math.round(performance.now() - inicio);
        if (!inventario.ok) {
            res.status(503).json({ status: "no-listo", inventario: `http-${inventario.status}`, ms });
            return;
        }
        res.json({ status: "listo", inventario: "ok", ms });
    } catch (error) {
        const ms = Math.round(performance.now() - inicio);
        const e = error as Error & { cause?: { code?: string } };
        const motivo = e.name === "TimeoutError" ? "timeout" : (e.cause?.code ?? e.message);
        res.status(503).json({ status: "no-listo", inventario: motivo, ms });
    }
});

/// listado de pedidos
app.get("/pedidos",(_req: Request, res: Response) =>{

    res.json([...pedidosPorClave.values()]);

});
// saervicio de ingreso de pedidos

app.post("/pedidos", async (req: Request, res: Response) => {
    const { sku, cantidad } = req.body ?? {};
    if (typeof sku !== "string" || !Number.isInteger(cantidad) || cantidad <= 0 || cantidad > 2_147_483_647) {
        res.status(400).json({ error: "sku debe ser texto y cantidad un entero positivo de 32 bits" });
        return;
    }

    const clave = req.get("Idempotency-Key")?.trim() || randomUUID();
    if (clavesEnCurso.has(clave)) {
        console.log(`[pedidos] clave=${clave} en curso HTTP 409`);
        res.status(409).json({ error: "Ya se está procesando un pedido con esta clave" });
        return;
    }

    const previo = pedidosPorClave.get(clave);
    if (previo) {
        if (previo.sku !== sku || previo.cantidad !== cantidad) {
            console.log(`[pedidos] clave=${clave} datos distintos HTTP 422`);
            res.status(422).json({ error: "La clave ya se usó con otros datos" });
            return;
        }
        console.log(`[pedidos] clave=${clave} pedido repetido HTTP 201`);
        res.set("Idempotent-Replayed", "true").status(201).json(previo);
        return;
    }

    clavesEnCurso.add(clave);
    try {
        await reservar(sku, cantidad, clave, TIMEOUT_MS);
        const pedido: Pedido = { id: randomUUID(), sku, cantidad, creadoEn: new Date().toISOString() };
        pedidosPorClave.set(clave, pedido);
        console.log(`[pedidos] clave=${clave} pedido creado HTTP 201`);
        res.status(201).json(pedido);
    } catch (error) {
        const fallo = error as ServiceError;
        const status = HTTP_DE[fallo.code] ?? 502;
        console.error(`[pedidos] clave=${clave} error de Inventario HTTP ${status}`);
        res.status(status).json({ error: fallo.details || fallo.message });
    } finally {
        clavesEnCurso.delete(clave);
    }
});

/////
    function leerN(req: Request):number{
        const n = Number(req.query.n ?? REPORTE_N);
        return Number.isInteger(n) && n>0 && n<=50_000_000 ? n : REPORTE_N;
    };

app.get("/reporte/bloqueante",(req: Request, res: Response )=>{
    const n= leerN(req);
    const inicio= performance.now();
    const primos= contarPrimos(n);
    const duracionMs=Math.round(performance.now()-inicio);
    res.json({modo:"bloqueando",n, primos, duracionMs});
});

/// con el hilo del worker
// importar libreria de path y worker
//import {Worker} from "node:worker_threads"; // importar el uso de lworker 
//import path from "node:path"

function contarPrimosenWorker(n:number): Promise<number>{

    return new Promise (( resolve,reject)=>{
            const archivo = path.join (__dirname, "worker-reporte.js");
            const w= new Worker(archivo, {workerData:{n}});
        w.once("message",(primos: number) => resolve(primos) );
        w.once("error",reject);

        });

};

app.get("/reporte/worker", async (req: Request, res: Response )=>{
 const n= leerN(req);
    const inicio= performance.now();
    const primos= await contarPrimosenWorker(n);
    const duracionMs=Math.round(performance.now()-inicio);
    res.json({modo:"worker",n, primos, duracionMs});

});

app.get("/reporte/pool", async (req: Request, res: Response) => {
    const n = leerN(req);
    const inicio = performance.now();
    try {
        const primos = await contarPrimosEnPool(n);
        const duracionMs = Math.round(performance.now() - inicio);
        res.json({ modo: "pool", n, primos, duracionMs });
    } catch (error) {
        if (error instanceof PoolLleno) {
            res.setHeader("Retry-After", "1");
            res.status(503).json({ error: error.message, pool: estadoPool() });
            return;
        }
        res.status(500).json({ error: "No se pudo completar el reporte" });
    }
});

// puerto en el que escucha
app.listen(PORT,()=>{

console.log("servivio de pedidos escuchando en el puerto: "+PORT+ " inventario: "+INVENTARIO_URL+ " timeout: "+TIMEOUT_MS+"ms");        


});







