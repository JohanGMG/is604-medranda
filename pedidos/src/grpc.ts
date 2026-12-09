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
    [grpc.status.ALREADY_EXISTS]: 422,
    [grpc.status.INVALID_ARGUMENT]: 400,
    [grpc.status.NOT_FOUND]: 404,
    [grpc.status.FAILED_PRECONDITION]: 409,
    [grpc.status.UNAVAILABLE]: 503,
    [grpc.status.DEADLINE_EXCEEDED]: 504,
};

export async function reservar(sku: string, cantidad: number, clave: string, timeoutMs: number): Promise<Reserva> {
    const maxIntentos = 3;
    for (let intento = 1; ; intento++) {
        try {
            return await enviarReserva(sku, cantidad, clave, timeoutMs);
        } catch (error) {
            const { code } = error as grpc.ServiceError;
            console.warn(`[pedidos] Reservar clave=${clave} intento=${intento}/${maxIntentos} ${grpc.status[code]}`);
            if (intento === maxIntentos || (code !== grpc.status.UNAVAILABLE && code !== grpc.status.DEADLINE_EXCEEDED)) {
                throw error;
            }
            const tope = 200 * 2 ** (intento - 1);
            const espera = Math.round(tope / 2 + Math.random() * tope / 2);
            await new Promise<void>((resolver) => setTimeout(resolver, espera));
        }
    }
}

function enviarReserva(sku: string, cantidad: number, clave: string, timeoutMs: number): Promise<Reserva> {
    return new Promise((resolver, rechazar) => {
        cliente.reservar(
            { sku, cantidad, clave },
            { deadline: Date.now() + timeoutMs },
            (error: grpc.ServiceError | null, reserva: Reserva) => {
                if (error) rechazar(error);
                else resolver(reserva);
            },
        );
    });
}
