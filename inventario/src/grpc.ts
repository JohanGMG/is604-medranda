import * as grpc from "@grpc/grpc-js";
import { loadSync } from "@grpc/proto-loader";
import { join } from "node:path";
import { consultarStock, reservarStock, esperarRetardo } from "./stock";

interface Reserva {
    sku: string;
    reservado: number;
    restante: number;
}

const reservasPorClave = new Map<string, Reserva>();
export const caos = { lentas: 0 };

const contrato = loadSync(join(__dirname, "../inventario.proto"), { defaults: true });
const { Inventario } = grpc.loadPackageDefinition(contrato).inventario as {
    Inventario: grpc.ServiceClientConstructor;
};

const consultar: grpc.handleUnaryCall<{ sku: string }, { sku: string; disponible: number }> =
    async ({ request: { sku } }, responder) => {
        await esperarRetardo();
        const disponible = consultarStock(sku);
        if (disponible === undefined) {
            responder({ code: grpc.status.NOT_FOUND, details: "sku no encontrado " + sku });
            return;
        }
        responder(null, { sku, disponible });
    };

const reservar: grpc.handleUnaryCall<
    { sku: string; cantidad: number; clave: string },
    Reserva
> = async ({ request: { sku, cantidad, clave } }, responder) => {
    if (caos.lentas > 0) {
        caos.lentas--;
        console.log(`[inventario] clave=${clave} respuesta lenta (3000 ms)`);
        await new Promise<void>((resolver) => setTimeout(resolver, 3000));
    } else {
        await esperarRetardo();
    }

    const previa = reservasPorClave.get(clave);
    if (previa) {
        if (previa.sku !== sku || previa.reservado !== cantidad) {
            console.warn(`[inventario] clave=${clave} ALREADY_EXISTS`);
            responder({ code: grpc.status.ALREADY_EXISTS, details: "La clave ya se usó con otros datos" });
            return;
        }
        console.log(`[inventario] clave=${clave} reserva repetida restante=${previa.restante}`);
        responder(null, previa);
        return;
    }

    const resultado = reservarStock(sku, cantidad);

    switch (resultado.estado) {
        case "cantidad-invalida":
            responder({ code: grpc.status.INVALID_ARGUMENT, details: "cantidad debe ser un entero mayor que 0" });
            return;
        case "sku-desconocido":
            responder({ code: grpc.status.NOT_FOUND, details: "sku no encontrado " + sku });
            return;
        case "stock-insuficiente":
            responder({ code: grpc.status.FAILED_PRECONDITION, details: "stock insuficiente" });
            return;
        case "reservado":
            if (clave) reservasPorClave.set(clave, resultado.reserva);
            console.log(`[inventario] clave=${clave} sku=${sku} cantidad=${cantidad} restante=${resultado.reserva.restante}`);
            responder(null, resultado.reserva);
    }
};

export function iniciarGrpc(): void {
    const direccion = process.env.GRPC_BIND ?? "0.0.0.0:50051";
    const servidor = new grpc.Server();
    servidor.addService(Inventario.service, { consultarStock: consultar, reservar });
    servidor.bindAsync(direccion, grpc.ServerCredentials.createInsecure(), (error) => {
        if (error) throw error;
        console.log("Inventario gRPC escuchando en " + direccion);
    });
}
