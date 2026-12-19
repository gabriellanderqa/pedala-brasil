// Cycling Power Service (0x1818). Fornece potência/cadência de qualquer rolo ou medidor de potência.
// Se houver a característica proprietária da Wahoo, também controla a resistência (KICKR/Snap/Core antigos).
import { DataHandler, SimParams, Trainer, WriteQueue, clamp, writeChar } from './types';

export const CPS_SERVICE = 0x1818;
const CP_MEASUREMENT = 0x2a63;
export const WAHOO_CONTROL = 'a026e005-0a7d-4ab3-97fa-f1500f9feb8b';

export function makeCpsParser() {
  let lastRevs = -1;
  let lastTime = 0;
  let lastCadence = 0;
  let lastCadenceAt = 0;
  return (dv: DataView) => {
    const flags = dv.getUint16(0, true);
    const power = dv.getInt16(2, true);
    let i = 4;
    if (flags & 0x0001) i += 1; // balanço de pedal
    if (flags & 0x0004) i += 2; // torque acumulado
    if (flags & 0x0010) i += 6; // dados de roda
    let cadence: number | undefined;
    if (flags & 0x0020) {
      const revs = dv.getUint16(i, true);
      const time = dv.getUint16(i + 2, true); // 1/1024 s
      if (lastRevs >= 0) {
        const dRevs = (revs - lastRevs + 65536) % 65536;
        const dt = ((time - lastTime + 65536) % 65536) / 1024;
        if (dt > 0 && dRevs > 0) {
          lastCadence = (dRevs / dt) * 60;
          lastCadenceAt = performance.now();
        }
      }
      lastRevs = revs;
      lastTime = time;
      cadence = performance.now() - lastCadenceAt < 3000 ? lastCadence : 0;
    }
    return { power, cadence };
  };
}

export async function connectCps(
  device: BluetoothDevice,
  service: BluetoothRemoteGATTService,
  onData: DataHandler,
  log: (m: string) => void,
): Promise<Trainer> {
  const meas = await service.getCharacteristic(CP_MEASUREMENT);
  const parse = makeCpsParser();
  meas.addEventListener('characteristicvaluechanged', (e) => {
    const dv = (e.target as BluetoothRemoteGATTCharacteristic).value;
    if (dv) onData(parse(dv));
  });
  await meas.startNotifications();

  let wahoo: BluetoothRemoteGATTCharacteristic | null = null;
  try {
    wahoo = await service.getCharacteristic(WAHOO_CONTROL);
  } catch {
    log('Sem controle de resistência: o rolo será usado apenas como medidor de potência.');
  }

  if (!wahoo) {
    return {
      name: device.name ?? 'Medidor de potência',
      protocol: 'Cycling Power (somente leitura)',
      controllable: false,
      setSimulation: async () => undefined,
      setTargetPower: async () => undefined,
      disconnect: () => device.gatt?.disconnect(),
    };
  }

  const ctrl = wahoo;
  await ctrl.startNotifications().catch(() => undefined);
  const q = new WriteQueue();
  const send = (b: number[]) => q.run(() => writeChar(ctrl, b));
  const u16 = (op: number, v: number) => {
    const x = clamp(Math.round(v), 0, 65535);
    return [op, x & 0xff, (x >> 8) & 0xff];
  };
  await send([0x20, 0xee, 0xfc]); // unlock
  let simModeFor = '';

  return {
    name: device.name ?? 'Wahoo KICKR',
    protocol: 'Wahoo (legado)',
    controllable: true,
    setSimulation: async (p: SimParams) => {
      const key = `${p.riderKg}|${p.crr}|${p.cw}`;
      if (key !== simModeFor) {
        const kg = clamp(Math.round(p.riderKg * 100), 0, 65535);
        const crr = clamp(Math.round(p.crr * 10000), 0, 65535);
        const wrc = clamp(Math.round(p.cw * 1000), 0, 65535);
        await send([0x43, kg & 0xff, kg >> 8, crr & 0xff, crr >> 8, wrc & 0xff, wrc >> 8]);
        simModeFor = key;
      }
      await send(u16(0x47, (p.windSpeed + 32.768) * 1000)); // vento
      await send(u16(0x46, (clamp(p.grade / 100, -1, 1) + 1) * 32768)); // inclinação
    },
    setTargetPower: (w) => {
      simModeFor = '';
      return send(u16(0x42, w));
    },
    disconnect: () => device.gatt?.disconnect(),
  };
}
