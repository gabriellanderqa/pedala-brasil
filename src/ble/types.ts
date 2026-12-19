/** Leitura vinda de qualquer rolo/sensor. Campos ausentes = não informados pelo aparelho. */
export interface TrainerData {
  power?: number; // W
  cadence?: number; // rpm
  speedKmh?: number; // velocidade reportada pelo rolo (não usada na física)
  heartRate?: number; // bpm
}

/** Parâmetros de simulação enviados ao rolo (modo SIM). */
export interface SimParams {
  grade: number; // inclinação em %
  windSpeed: number; // vento contra em m/s (negativo = a favor)
  crr: number; // coeficiente de rolagem (ex.: 0.004)
  cw: number; // coeficiente de resistência do vento em kg/m (ex.: 0.51)
  riderKg: number; // massa total ciclista+bike (usado pelo protocolo Wahoo)
}

export interface Trainer {
  name: string;
  protocol: string;
  /** false = só lê potência (ex.: rolo antigo com Cycling Power), sem controlar resistência. */
  controllable: boolean;
  setSimulation(p: SimParams): Promise<void>;
  setTargetPower(watts: number): Promise<void>;
  disconnect(): void;
}

export type DataHandler = (d: TrainerData) => void;

/** Serializa escritas GATT: Web Bluetooth rejeita operações simultâneas na mesma conexão. */
export class WriteQueue {
  private tail: Promise<unknown> = Promise.resolve();
  run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.tail.then(fn, fn);
    this.tail = next.catch(() => undefined);
    return next;
  }
}

export async function writeChar(c: BluetoothRemoteGATTCharacteristic, bytes: number[] | Uint8Array) {
  const buf = new Uint8Array(bytes);
  if (c.properties.write && c.writeValueWithResponse) return c.writeValueWithResponse(buf);
  if (c.writeValueWithoutResponse && c.properties.writeWithoutResponse) return c.writeValueWithoutResponse(buf);
  return c.writeValue(buf);
}

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
