import { CharacteristicValue, HapStatusError, PlatformAccessory, Service } from 'homebridge';
import { SpaAccessory } from './accessory.js';
import { SpaNETHomebridgePlatform } from '../platform.js';
import { SpaSnapshot } from '../types.js';

/**
 * Exposes the spa lights as a HomeKit lightbulb with on/off control and five brightness steps.
 */
export class LightsAccessory extends SpaAccessory {
  private readonly service: Service;

  constructor(platform: SpaNETHomebridgePlatform, accessory: PlatformAccessory) {
    super(platform, accessory);
    const { Characteristic } = this.platform;

    this.service = this.getOrAddService(this.platform.Service.Lightbulb);
    this.service.setCharacteristic(Characteristic.Name, this.device.displayName);

    this.service.getCharacteristic(Characteristic.On)
      .onGet(() => this.snapshot().lights.lightOn)
      .onSet(value => this.setOn(value));

    this.service.getCharacteristic(Characteristic.Brightness)
      .onGet(() => this.snapshot().lights.lightBrightness * 20)
      .onSet(value => this.debounce('brightness', () => this.setBrightness(value)))
      .setProps({ minValue: 0, maxValue: 100, minStep: 20 });
  }

  private async setOn(value: CharacteristicValue): Promise<void> {
    const on = value as boolean;
    await this.performSet(`lights ${on ? 'on' : 'off'}`, () => this.api.setLightStatus(this.device.apiId!, this.spaId, on));
  }

  private async setBrightness(value: CharacteristicValue): Promise<void> {
    const roundedPercent = Math.ceil(value as number / 20) * 20;
    if (roundedPercent <= 0) {
      return;
    }
    await this.performSet(`lights brightness to ${roundedPercent}%`,
      () => this.api.setLightBrightness(this.device.apiId!, this.spaId, roundedPercent / 20));
    this.service.updateCharacteristic(this.platform.Characteristic.Brightness, roundedPercent);
  }

  protected update(snapshot: SpaSnapshot): void {
    const { Characteristic } = this.platform;
    this.service.updateCharacteristic(Characteristic.On, snapshot.lights.lightOn);
    this.service.updateCharacteristic(Characteristic.Brightness, snapshot.lights.lightBrightness * 20);
  }

  protected setUnavailable(error: HapStatusError): void {
    const { Characteristic } = this.platform;
    this.service.updateCharacteristic(Characteristic.On, error);
    this.service.updateCharacteristic(Characteristic.Brightness, error);
  }
}
