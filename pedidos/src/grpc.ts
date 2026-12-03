import * as grpc from "@grpc/grpc-js";
import { loadSync } from "@grpc/proto-loader";
import { join } from "node:path";

interface Reserva {
    sku: string;
    reservado: number;
    restante: number;
}

const contrato = loadSync(join(__dirname, "../inventario.proto"));
const { Inventario } = grpc.loadPackageDefinition(contrato).inventario as {
    Inventario: grpc.ServiceClientConstructor;
};
const cliente = new Inventario(
    process.env.INVENTARIO_GRPC ?? "127.0.0.1:50051",
    grpc.credentials.createInsecure(),
);

export const HTTP_DE: Partial<Record<grpc.status, number>> = {
    [grpc.status.INVALID_ARGUMENT]: 400,
    [grpc.status.NOT_FOUND]: 404,
    [grpc.status.FAILED_PRECONDITION]: 409,
    [grpc.status.UNAVAILABLE]: 503,
    [grpc.status.DEADLINE_EXCEEDED]: 504,
};

export function reservar(sku: string, cantidad: number, timeoutMs: number): Promise<Reserva> {
    return new Promise((resolver, rechazar) => {
        cliente.reservar(
            { sku, cantidad },
            { deadline: Date.now() + timeoutMs },
            (error: grpc.ServiceError | null, reserva: Reserva) => {
                if (error) rechazar(error);
                else resolver(reserva);
            },
        );
    });
}
