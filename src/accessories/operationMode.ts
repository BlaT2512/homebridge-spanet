import { CharacteristicValue, HapStatusError, PlatformAccessory, Service } from 'homebridge';
import { SpaAccessory } from './accessory.js';
import { SpaNETHomebridgePlatform } from '../platform.js';
import { SpaSnapshot } from '../types.js';

/**
 * An operation mode the spa can be in, pairing the SpaNET API's identifiers for the mode with the
 * switch shown in HomeKit.
 */
interface OperationMode {
  /** The mode name as reported by the information endpoint, e.g. 'NORM'. */
  code: string;
  /** The numeric mode used when selecting the mode via the API. */
  apiMode: number;
  /** The switch name shown in HomeKit. */
  label: string;
}

const OPERATION_MODES: OperationMode[] = [
  { code: 'NORM', apiMode: 1, label: 'Normal' },
  { code: 'ECON', apiMode: 2, label: 'Economy' },
  { code: 'AWAY', apiMode: 3, label: 'Away' },
  { code: 'WEEK', apiMode: 4, label: 'Week' },
];

/**
 * Exposes the spa operation mode as a group of four mutually exclusive HomeKit switches (Normal,
 * Economy, Away, Week). Turning one on selects that mode; the mode that is active cannot be
 * turned off directly, matching the spa's own behaviour.
 */
export class OperationModeAccessory extends SpaAccessory {
  private readonly services: Service[];

  constructor(platform: SpaNETHomebridgePlatform, accessory: PlatformAccessory) {
    super(platform, accessory);
    const { Characteristic } = this.platform;

    this.services = [
      this.getOrAddService(this.platform.Service.Switch),
      this.accessory.getService('Economy') ||
        this.accessory.addService(this.platform.Service.Switch, 'Economy', this.device.deviceId + '-ECON'),
      this.accessory.getService('Away') ||
        this.accessory.addService(this.platform.Service.Switch, 'Away', this.device.deviceId + '-AWAY'),
      this.accessory.getService('Week') ||
        this.accessory.addService(this.platform.Service.Switch, 'Week', this.device.deviceId + '-WEEK'),
    ];

    OPERATION_MODES.forEach((mode, index) => {
      const service = this.services[index];
      service.setCharacteristic(Characteristic.Name, mode.label);
      service.getCharacteristic(Characteristic.On)
        .onGet(() => this.snapshot().information.settingsSummary.operationMode === mode.code)
        .onSet(value => this.setMode(mode, index, value));
    });
  }

  private async setMode(mode: OperationMode, index: number, value: CharacteristicValue): Promise<void> {
    if (!value) {
      // A mode cannot be turned off, only replaced by selecting another, so restore the switch
      this.services[index].updateCharacteristic(this.platform.Characteristic.On, true);
      return;
    }
    await this.performSet(`operation mode to ${mode.label}`, () => this.api.setOperationMode(this.spaId, mode.apiMode));
    this.services.forEach((service, otherIndex) => {
      if (otherIndex !== index) {
        service.updateCharacteristic(this.platform.Characteristic.On, false);
      }
    });
  }

  protected update(snapshot: SpaSnapshot): void {
    const activeCode = snapshot.information.settingsSummary.operationMode;
    OPERATION_MODES.forEach((mode, index) => {
      this.services[index].updateCharacteristic(this.platform.Characteristic.On, mode.code === activeCode);
    });
  }

  protected setUnavailable(error: HapStatusError): void {
    for (const service of this.services) {
      service.updateCharacteristic(this.platform.Characteristic.On, error);
    }
  }
}
