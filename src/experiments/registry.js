// 实验注册表：顺序即实验站编号（目录面板按学科分组，键盘数字键按编号切换）
import { meta as chaos, create as createChaos } from './chaos/index.js';
import { meta as orbit, create as createOrbit } from './orbit/index.js';
import { meta as relativity, create as createRelativity } from './relativity/index.js';
import { meta as maxwell, create as createMaxwell } from './maxwell/index.js';
import { meta as gyro, create as createGyro } from './gyro/index.js';
import { meta as bridge, create as createBridge } from './bridge/index.js';
import { meta as helmholtz, create as createHelmholtz } from './helmholtz/index.js';
import { meta as polarize, create as createPolarize } from './polarize/index.js';
import { meta as hydrogen, create as createHydrogen } from './hydrogen/index.js';
import { meta as refract, create as createRefract } from './refract/index.js';
import { meta as thinfilm, create as createThinfilm } from './thinfilm/index.js';
import { meta as singleslit, create as createSingleslit } from './singleslit/index.js';
import { meta as compton, create as createCompton } from './compton/index.js';
import { meta as davisson, create as createDavisson } from './davisson/index.js';
import { meta as decay, create as createDecay } from './decay/index.js';
import { meta as oscillators, create as createOscillators } from './oscillators/index.js';
import { meta as rigid, create as createRigid } from './rigid/index.js';
import { meta as waves, create as createWaves } from './waves/index.js';
import { meta as gas, create as createGas } from './gas/index.js';
import { meta as heatengine, create as createHeatEngine } from './heatengine/index.js';
import { meta as hall, create as createHall } from './hall/index.js';
import { meta as photoelectric, create as createPhotoelectric } from './photoelectric/index.js';
import { meta as massspec, create as createMassSpec } from './massspec/index.js';
import { meta as cyclotron, create as createCyclotron } from './cyclotron/index.js';
import { meta as michelson, create as createMichelson } from './michelson/index.js';
import { meta as newtonrings, create as createNewtonRings } from './newtonrings/index.js';
import { meta as doubleslit, create as createDoubleSlit } from './doubleslit/index.js';
import { meta as spectrometer, create as createSpectrometer } from './spectrometer/index.js';
import { meta as grating, create as createGrating } from './grating/index.js';
import { meta as crt, create as createCrt } from './crt/index.js';
import { meta as transformer, create as createTransformer } from './transformer/index.js';
import { meta as oscilloscope, create as createOscilloscope } from './oscilloscope/index.js';
import { meta as foucault, create as createFoucault } from './foucault/index.js';
import { meta as cavendish, create as createCavendish } from './cavendish/index.js';
import { meta as cradle, create as createCradle } from './cradle/index.js';
import { meta as millikan, create as createMillikan } from './millikan/index.js';
import { meta as lens, create as createLens } from './lens/index.js';
import { meta as frankhertz, create as createFrankHertz } from './frankhertz/index.js';
import { meta as coulomb, create as createCoulomb } from './coulomb/index.js';
import { meta as cloudchamber, create as createCloudChamber } from './cloudchamber/index.js';
import { meta as reactor, create as createReactor } from './reactor/index.js';
import { meta as rutherford, create as createRutherford } from './rutherford/index.js';

export const CATEGORIES = [
  { id: 'mechanics', name: '力学', en: 'MECHANICS', color: '#6fe6ff' },
  { id: 'electromagnetism', name: '电磁学', en: 'ELECTROMAGNETISM', color: '#ffb454' },
  { id: 'optics', name: '光学', en: 'OPTICS', color: '#c79bff' },
  { id: 'atomic', name: '原子与核', en: 'ATOMIC & NUCLEAR', color: '#7dffb0' },
  { id: 'thermo', name: '热学', en: 'THERMODYNAMICS', color: '#ff8a6a' },
  { id: 'relativity', name: '相对论', en: 'RELATIVITY', color: '#f2fbff' },
];

const station = (meta, category, create) => ({ ...meta, category, create });

export const EXPERIMENTS = [
  station(chaos, 'mechanics', createChaos),
  station(orbit, 'mechanics', createOrbit),
  station(oscillators, 'mechanics', createOscillators),
  station(rigid, 'mechanics', createRigid),
  station(waves, 'mechanics', createWaves),
  station(foucault, 'mechanics', createFoucault),
  station(cavendish, 'mechanics', createCavendish),
  station(cradle, 'mechanics', createCradle),
  station(gas, 'thermo', createGas),
  station(heatengine, 'thermo', createHeatEngine),
  station(hall, 'electromagnetism', createHall),
  station(photoelectric, 'atomic', createPhotoelectric),
  station(massspec, 'electromagnetism', createMassSpec),
  station(cyclotron, 'electromagnetism', createCyclotron),
  station(michelson, 'optics', createMichelson),
  station(newtonrings, 'optics', createNewtonRings),
  station(doubleslit, 'optics', createDoubleSlit),
  station(spectrometer, 'optics', createSpectrometer),
  station(grating, 'optics', createGrating),
  station(crt, 'electromagnetism', createCrt),
  station(transformer, 'electromagnetism', createTransformer),
  station(oscilloscope, 'electromagnetism', createOscilloscope),
  station(millikan, 'atomic', createMillikan),
  station(lens, 'optics', createLens),
  station(frankhertz, 'atomic', createFrankHertz),
  station(coulomb, 'electromagnetism', createCoulomb),
  station(cloudchamber, 'atomic', createCloudChamber),
  station(reactor, 'atomic', createReactor),
  station(rutherford, 'atomic', createRutherford),
  station(relativity, 'relativity', createRelativity),
  station(maxwell, 'mechanics', createMaxwell),
  station(gyro, 'mechanics', createGyro),
  station(bridge, 'electromagnetism', createBridge),
  station(helmholtz, 'electromagnetism', createHelmholtz),
  station(polarize, 'optics', createPolarize),
  station(hydrogen, 'atomic', createHydrogen),
  station(refract, 'optics', createRefract),
  station(thinfilm, 'optics', createThinfilm),
  station(singleslit, 'optics', createSingleslit),
  station(compton, 'atomic', createCompton),
  station(davisson, 'atomic', createDavisson),
  station(decay, 'atomic', createDecay),
];
