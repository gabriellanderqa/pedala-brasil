// Fitness Machine Service (FTMS, Bluetooth SIG) — padrão usado pela maioria dos rolos atuais:
// ThinkRider (X7, XX Pro, A1...), Wahoo KICKR (fw recente), Tacx (fw recente), Elite, Saris, JetBlack,
// Magene, Van Rysel/Decathlon, Xplova, Zycle, Kinetic etc.
import { DataHandler, SimParams, Trainer, WriteQueue, clamp, writeChar } from './types';

export const FTMS_SERVICE = 0x1826;
const INDOOR_BIKE_DATA = 0x2ad2;
const CONTROL_POINT = 0x2ad9;

const OP = {
  REQUEST_CONTROL: 0x00,
  RESET: 0x01,
  SET_TARGET_POWER: 0x05,
  START_RESUME: 0x07,
  SET_SIMULATION: 0x11,
  RESPONSE: 0x80,
} as const;

/** Decodifica a característica Indoor Bike Data (0x2AD2). Os campos são presentes conforme as flags. */
export function parseIndoorBikeData(dv: DataView) {
  const flags = dv.getUint16(0, true);
  let i = 2;
  const out: { speedKmh?: number; cadence?: number; power?: number; heartRate?: number } = {};
  if (!(flags & 0x0001)) { out.speedKmh = dv.getUint16(i, true) / 100; i += 2; } // bit0 = "More Data" invertido
  if (flags & 0x0002) i += 2; // velocidade média
  if (flags & 0x0004) { out.cadence = dv.getUint16(i, true) / 2; i += 2; }
  if (flags & 0x0008) i += 2; // cadência média
  if (flags & 0x0010) i += 3; // distância total (uint24)
  if (flags & 0x0020) i += 2; // nível de resistência
  if (flags & 0x0040) { out.power = dv.getInt16(i, true); i += 2; }
  if (flags & 0x0080) i += 2; // potência média
  if (flags & 0x0100) i += 5; // energia gasta
  if (flags & 0x0200) { out.heartRate = dv.getUint8(i); i += 1; }
  return out;
}

export function simulationCommand(p: SimParams): number[] {
  const wind = clamp(Math.round(p.windSpeed * 1000), -32768, 32767); // 0.001 m/s
  const grade = clamp(Math.round(p.grade * 100), -32768, 32767); // 0.01 %
  const crr = clamp(Math.round(p.crr * 10000), 0, 255); // 0.0001
  const cw = clamp(Math.round(p.cw * 100), 0, 255); // 0.01 kg/m
  return [OP.SET_SIMULATION, wind & 0xff, (wind >> 8) & 0xff, grade & 0xff, (grade >> 8) & 0xff, crr, cw];
}

export async function connectFtms(
  device: BluetoothDevice,
  service: BluetoothRemoteGATTService,
  onData: DataHandler,
  log: (m: string) => void,
): Promise<Trainer> {
  const data = await service.getCharacteristic(INDOOR_BIKE_DATA);
  data.addEventListener('characteristicvaluechanged', (e) => {
    const dv = (e.target as BluetoothRemoteGATTCharacteristic).value;
    if (dv) onData(parseIndoorBikeData(dv));
  });
  await data.startNotifications();

  const cp = await service.getCharacteristic(CONTROL_POINT);
  cp.addEventListener('characteristicvaluechanged', (e) => {
    const dv = (e.target as BluetoothRemoteGATTCharacteristic).value;
    if (dv && dv.getUint8(0) === OP.RESPONSE && dv.getUint8(2) !== 0x01) {
      log(`FTMS: comando 0x${dv.getUint8(1).toString(16)} recusado (código ${dv.getUint8(2)})`);
    }
  });
  await cp.startNotifications(); // indicações de resposta

  const q = new WriteQueue();
  const send = (bytes: number[]) => q.run(() => writeChar(cp, bytes));
  await send([OP.REQUEST_CONTROL]);
  await send([OP.START_RESUME]).catch(() => undefined); // nem todos exigem

  return {
    name: device.name ?? 'Rolo FTMS',
    protocol: 'FTMS',
    controllable: true,
    setSimulation: (p) => send(simulationCommand(p)),
    setTargetPower: (w) => {
      const v = clamp(Math.round(w), 0, 4000);
      return send([OP.SET_TARGET_POWER, v & 0xff, (v >> 8) & 0xff]);
    },
    disconnect: () => device.gatt?.disconnect(),
  };
}
