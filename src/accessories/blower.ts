import { CharacteristicValue, HapStatusError, PlatformAccessory, Service } from 'homebridge';
import { SpaAccessory } from './accessory.js';
import { SpaNETHomebridgePlatform } from '../platform.js';
import { SpaSnapshot } from '../types.js';

/**
 * Exposes the spa air blower as a HomeKit fan with on/off control and five rotation speed steps.
 */
export class BlowerAccessory extends SpaAccessory {
  private readonly service: Service;

  constructor(platform: SpaNETHomebridgePlatform, accessory: PlatformAccessory) {
    super(platform, accessory);
    const { Characteristic } = this.platform;

    this.service = this.getOrAddService(this.platform.Service.Fan);
    this.service.setCharacteristic(Characteristic.Name, this.device.displayName);

    this.service.getCharacteristic(Characteristic.On)
      .onGet(() => this.isOn(this.snapshot()))
      .onSet(value => this.setOn(value));

    this.service.getCharacteristic(Characteristic.RotationSpeed)
      .onGet(() => this.speedPercent(this.snapshot()))
      .onSet(value => this.debounce('speed', () => this.setSpeed(value)))
      .setProps({ minValue: 0, maxValue: 100, minStep: 20 });
  }

  private isOn(snapshot: SpaSnapshot): boolean {
    return snapshot.pumpsAndBlower.blower.blowerStatus !== 'off';
  }

  private speedPercent(snapshot: SpaSnapshot): number {
    return snapshot.pumpsAndBlower.blower.blowerVariableSpeed * 20;
  }

  private async setOn(value: CharacteristicValue): Promise<void> {
    const on = value as boolean;
    const speed = this.platform.poller?.latest?.pumpsAndBlower.blower.blowerVariableSpeed ?? 5;
    await this.performSet(`blower ${on ? 'on' : 'off'}`, () => this.api.setBlower(this.device.apiId!, this.spaId, on, speed));
  }

  private async setSpeed(value: CharacteristicValue): Promise<void> {
    const roundedPercent = Math.ceil(value as number / 20) * 20;
    if (roundedPercent <= 0) {
      return;
    }
    await this.performSet(`blower speed to ${roundedPercent}%`, () => this.api.setBlower(this.device.apiId!, this.spaId, true, roundedPercent / 20));
    this.service.updateCharacteristic(this.platform.Characteristic.On, true);
    this.service.updateCharacteristic(this.platform.Characteristic.RotationSpeed, roundedPercent);
  }

  protected update(snapshot: SpaSnapshot): void {
    const { Characteristic } = this.platform;
    this.service.updateCharacteristic(Characteristic.On, this.isOn(snapshot));
    this.service.updateCharacteristic(Characteristic.RotationSpeed, this.speedPercent(snapshot));
  }

  protected setUnavailable(error: HapStatusError): void {
    const { Characteristic } = this.platform;
    this.service.updateCharacteristic(Characteristic.On, error);
    this.service.updateCharacteristic(Characteristic.RotationSpeed, error);
  }
}
