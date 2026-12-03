export const RETARDO_MS = Number(process.env.RETARDO_MS ?? 1000);

const stock = new Map<string, number>([
    ["Laptop-14", 5],
    ["MOUSE-USB", 40],
    ["TECLADO-ES", 12],
    ["MONITOR-24", 0],
    ["MEDRANDA-USB", 25],
]);

export async function esperarRetardo(): Promise<void> {
    if (RETARDO_MS > 0) {
        await new Promise<void>((resolver) => setTimeout(resolver, RETARDO_MS));
    }
}

export function consultarStock(sku: string): number | undefined {
    return stock.get(sku);
}

export function reservarStock(sku: string, cantidad: unknown) {
    if (typeof cantidad !== "number" || !Number.isInteger(cantidad) || cantidad <= 0) {
        return { estado: "cantidad-invalida" } as const;
    }
    const disponible = consultarStock(sku);
    if (disponible === undefined) return { estado: "sku-desconocido" } as const;
    if (disponible < cantidad) return { estado: "stock-insuficiente", disponible } as const;

    const restante = disponible - cantidad;
    stock.set(sku, restante);
    return { estado: "reservado", reserva: { sku, reservado: cantidad, restante } } as const;
}
