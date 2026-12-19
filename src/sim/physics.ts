// Modelo físico de ciclismo: converte potência em velocidade virtual considerando
// gravidade (subida/descida), resistência de rolagem, arrasto aerodinâmico, vento e altitude.

export interface RiderConfig {
  riderKg: number;
  bikeKg: number;
  cda: number; // área frontal × coef. de arrasto (m²) — ~0,32 nos tops, ~0,25 no drop
  crr: number; // rolagem — asfalto bom ~0,004; paralelepípedo ~0,008
  drivetrainEff: number;
  maxDescentKmh: number; // "freio automático" em descidas técnicas
}

export const DEFAULT_RIDER: RiderConfig = {
  riderKg: 75,
  bikeKg: 9,
  cda: 0.32,
  crr: 0.004,
  drivetrainEff: 0.976,
  maxDescentKmh: 75,
};

const G = 9.80665;

/** Densidade do ar diminui com a altitude — subir a serra deixa o ar mais "leve". */
export const airDensity = (altitudeM: number) => 1.225 * Math.exp(-altitudeM / 8500);

export interface PhysicsInput {
  power: number;
  gradePct: number;
  headwindMs: number; // componente do vento contra (negativo = a favor)
  altitude: number;
  crr?: number; // sobrescreve o crr do ciclista (tipo de piso)
}

/** Avança a velocidade (m/s) em dt segundos. */
export function stepSpeed(v: number, input: PhysicsInput, cfg: RiderConfig, dt: number): number {
  const m = cfg.riderKg + cfg.bikeKg;
  const mEff = m + 1.5; // inércia rotacional das rodas
  const theta = Math.atan(input.gradePct / 100);
  const crr = input.crr ?? cfg.crr;
  const rho = airDensity(input.altitude);

  const vAir = v + input.headwindMs;
  const fGravity = m * G * Math.sin(theta);
  const fRolling = v > 0.05 ? m * G * crr * Math.cos(theta) : 0;
  const fAero = 0.5 * rho * cfg.cda * vAir * Math.abs(vAir);
  const fPedal = (Math.max(0, input.power) * cfg.drivetrainEff) / Math.max(v, 1.5);

  let a = (fPedal - fGravity - fRolling - fAero) / mEff;
  if (v <= 0.05 && a < 0) a = 0;
  let next = Math.max(0, v + a * dt);

  const vMax = cfg.maxDescentKmh / 3.6;
  if (next > vMax && input.gradePct < 0) next = Math.max(vMax, v - 3 * dt); // freia suavemente
  return next;
}

/** Coeficiente de resistência do vento enviado ao rolo (kg/m) ≈ ρ·CdA. */
export const trainerWindCoefficient = (cfg: RiderConfig, altitude: number) => airDensity(altitude) * cfg.cda;
