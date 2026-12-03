import * as grpc from "@grpc/grpc-js";
import { loadSync } from "@grpc/proto-loader";
import { join } from "node:path";
import { consultarStock, reservarStock, esperarRetardo } from "./stock";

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
    { sku: string; cantidad: number },
    { sku: string; reservado: number; restante: number }
> = async ({ request: { sku, cantidad } }, responder) => {
    await esperarRetardo();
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
