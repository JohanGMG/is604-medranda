import express, { Request, Response } from "express";
import { caos, iniciarGrpc } from "./grpc";
import { consultarStock, reservarStock, esperarRetardo, RETARDO_MS } from "./stock";

const PORT = Number(process.env.PORT ?? 3001);
const app = express();
app.use(express.json());

app.get("/health", (_req: Request, res: Response) => {
    res.json({ status: "ok", servicio: "inventario" });
});

app.post("/caos", (req: Request, res: Response) => {
    const lentas = req.body?.lentas ?? 1;
    if (!Number.isSafeInteger(lentas) || lentas < 0) {
        res.status(400).json({ error: "lentas debe ser un entero no negativo" });
        return;
    }
    caos.lentas = lentas;
    console.log(`[inventario] caos lentas=${lentas}`);
    res.json({ lentas });
});

app.get("/stock/:sku", async (req: Request<{ sku: string }>, res: Response) => {
    await esperarRetardo();
    const { sku } = req.params;
    const disponible = consultarStock(sku);
    if (disponible === undefined) {
        res.status(404).json({ error: "sku no encontrado " + sku });
        return;
    }
    res.json({ sku, disponible });
});

app.post("/stock/:sku/reservar", async (req: Request<{ sku: string }>, res: Response) => {
    const { sku } = req.params;
    const { cantidad } = req.body ?? {};
    await esperarRetardo();
    const resultado = reservarStock(sku, cantidad);
    switch (resultado.estado) {
        case "cantidad-invalida":
            res.status(400).json({ error: "cantidad debe ser un entero mayor que 0" });
            return;
        case "sku-desconocido":
            res.status(404).json({ error: "sku no encontrado " + sku });
            return;
        case "stock-insuficiente":
            res.status(409).json({ error: "stock insuficiente", sku, disponible: resultado.disponible, solicitado: cantidad });
            return;
        case "reservado":
            res.json(resultado.reserva);
    }
});

iniciarGrpc();
app.listen(PORT, () => {
    console.log("Inventario HTTP escuchando en " + PORT + " con retardo de " + RETARDO_MS + " ms");
});
