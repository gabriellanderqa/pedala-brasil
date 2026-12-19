// Tacx FE-C sobre BLE: mensagens ANT+ FE-C encapsuladas numa característica serial.
// Cobre rolos Tacx (Neo, Flux, Vortex Smart, Bushido Smart...) com firmware sem FTMS.
import { DataHandler, SimParams, Trainer, WriteQueue, clamp, writeChar } from './types';

export const FEC_SERVICE = '6e40fec1-b5a3-f393-e0a9-e50e24dcca9e';
const FEC_RX = '6e40fec2-b5a3-f393-e0a9-e50e24dcca9e'; // notificações do rolo
const FEC_TX = '6e40fec3-b5a3-f393-e0a9-e50e24dcca9e'; // escrita para o rolo

function antFrame(page: number[]): Uint8Array {
  const msg = [0xa4, 0x09, 0x4e, 0x05, ...page];
  const checksum = msg.reduce((a, b) => a ^ b, 0);
  return new Uint8Array([...msg, checksum]);
}

/** Página 51: Track Resistance (inclinação + rolagem). */
function trackResistance(gradePct: number, crr: number) {
  const g = clamp(Math.round((gradePct + 200) / 0.01), 0, 40000);
  const c = clamp(Math.round(crr / 5e-5), 0, 255);
  return antFrame([0x33, 0xff, 0xff, 0xff, 0xff, g & 0xff, (g >> 8) & 0xff, c]);
}

/** Página 50: Wind Resistance. */
function windResistance(cw: number, windMs: number) {
  const coef = clamp(Math.round(cw / 0.01), 0, 186);
  const wind = clamp(Math.round(windMs * 3.6) + 127, 0, 254); // km/h com offset 127
  return antFrame([0x32, 0xff, 0xff, 0xff, 0xff, coef, wind, 100]);
}

/** Página 49: Target Power (ERG), unidade 0,25 W. */
function targetPower(w: number) {
  const v = clamp(Math.round(w * 4), 0, 4000 * 4);
  return antFrame([0x31, 0xff, 0xff, 0xff, 0xff, 0xff, v & 0xff, (v >> 8) & 0xff]);
}

export async function connectFec(
  device: BluetoothDevice,
  service: BluetoothRemoteGATTService,
  onData: DataHandler,
): Promise<Trainer> {
  const rx = await service.getCharacteristic(FEC_RX);
  const tx = await service.getCharacteristic(FEC_TX);
  rx.addEventListener('characteristicvaluechanged', (e) => {
    const dv = (e.target as BluetoothRemoteGATTCharacteristic).value;
    if (!dv || dv.byteLength < 12 || dv.getUint8(0) !== 0xa4) return;
    const p = 4; // início do payload ANT
    const page = dv.getUint8(p);
    if (page === 0x19) {
      // Specific Trainer Data
      const cadence = dv.getUint8(p + 2);
      const power = dv.getUint8(p + 5) | ((dv.getUint8(p + 6) & 0x0f) << 8);
      onData({ cadence: cadence === 0xff ? undefined : cadence, power: power === 0xfff ? undefined : power });
    } else if (page === 0x10) {
      // General FE Data
      const speed = dv.getUint16(p + 4, true);
      const hr = dv.getUint8(p + 6);
      onData({ speedKmh: (speed / 1000) * 3.6, heartRate: hr && hr !== 0xff ? hr : undefined });
    }
  });
  await rx.startNotifications();

  const q = new WriteQueue();
  const send = (b: Uint8Array) => q.run(() => writeChar(tx, b));
  return {
    name: device.name ?? 'Rolo FE-C',
    protocol: 'FE-C (BLE)',
    controllable: true,
    setSimulation: async (p: SimParams) => {
      await send(windResistance(p.cw, p.windSpeed));
      await send(trackResistance(p.grade, p.crr));
    },
    setTargetPower: (w) => send(targetPower(w)),
    disconnect: () => device.gatt?.disconnect(),
  };
}
