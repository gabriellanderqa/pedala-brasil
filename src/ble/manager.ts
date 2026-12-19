import { connectCps, CPS_SERVICE } from './cps';
import { connectFec, FEC_SERVICE } from './fec';
import { connectFtms, FTMS_SERVICE } from './ftms';
import { DataHandler, Trainer } from './types';

const HR_SERVICE = 0x180d;
const HR_MEASUREMENT = 0x2a37;

export const bluetoothAvailable = () => typeof navigator !== 'undefined' && !!navigator.bluetooth;

/**
 * Abre o seletor de dispositivos e conecta ao rolo, escolhendo automaticamente o melhor protocolo:
 * FTMS → Tacx FE-C → Wahoo legado → Cycling Power (só leitura).
 */
export async function connectTrainer(onData: DataHandler, log: (m: string) => void, onDisconnect: () => void): Promise<Trainer> {
  const device = await navigator.bluetooth.requestDevice({
    filters: [{ services: [FTMS_SERVICE] }, { services: [FEC_SERVICE] }, { services: [CPS_SERVICE] }, { namePrefix: 'Tacx' }, { namePrefix: 'KICKR' }],
    optionalServices: [FTMS_SERVICE, FEC_SERVICE, CPS_SERVICE, HR_SERVICE, 'device_information'],
  });
  device.addEventListener('gattserverdisconnected', onDisconnect);
  log(`Conectando a ${device.name ?? 'dispositivo'}...`);
  const server = await device.gatt!.connect();

  const tryService = async (uuid: BluetoothServiceUUID) => {
    try {
      return await server.getPrimaryService(uuid);
    } catch {
      return null;
    }
  };

  const ftms = await tryService(FTMS_SERVICE);
  if (ftms) {
    try {
      return await connectFtms(device, ftms, onData, log);
    } catch (e) {
      log(`FTMS falhou (${(e as Error).message}); tentando outro protocolo.`);
    }
  }
  const fec = await tryService(FEC_SERVICE);
  if (fec) return connectFec(device, fec, onData);
  const cps = await tryService(CPS_SERVICE);
  if (cps) return connectCps(device, cps, onData, log);

  device.gatt?.disconnect();
  throw new Error('Nenhum protocolo de rolo compatível encontrado neste dispositivo.');
}

export async function connectHeartRate(onHr: (bpm: number) => void, onDisconnect: () => void) {
  const device = await navigator.bluetooth.requestDevice({ filters: [{ services: [HR_SERVICE] }] });
  device.addEventListener('gattserverdisconnected', onDisconnect);
  const server = await device.gatt!.connect();
  const svc = await server.getPrimaryService(HR_SERVICE);
  const ch = await svc.getCharacteristic(HR_MEASUREMENT);
  ch.addEventListener('characteristicvaluechanged', (e) => {
    const dv = (e.target as BluetoothRemoteGATTCharacteristic).value;
    if (!dv) return;
    onHr(dv.getUint8(0) & 1 ? dv.getUint16(1, true) : dv.getUint8(1));
  });
  await ch.startNotifications();
  return { name: device.name ?? 'Cinta cardíaca', disconnect: () => device.gatt?.disconnect() };
}

/** Rolo virtual para testar sem hardware: a potência vem do teclado/slider. */
export function createVirtualTrainer(): Trainer & { power: number } {
  return {
    name: 'Rolo virtual',
    protocol: 'Simulador',
    controllable: true,
    power: 150,
    async setSimulation() {},
    async setTargetPower(w) {
      this.power = w;
    },
    disconnect() {},
  };
}
