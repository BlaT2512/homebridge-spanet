import { CharacteristicValue, HapStatusError, PlatformAccessory, Service } from 'homebridge';
import { SpaAccessory } from './accessory.js';
import { SpaNETHomebridgePlatform } from '../platform.js';
import { SpaSnapshot } from '../types.js';

/**
 * Exposes the spa power save setting as a HomeKit switch. Turning it on uses either low or high
 * power save mode depending on the platform's highPowerSave configuration.
 */
export class PowerSaveAccessory extends SpaAccessory {
  private readonly service: Service;

  constructor(platform: SpaNETHomebridgePlatform, accessory: PlatformAccessory) {
    super(platform, accessory);
    const { Characteristic } = this.platform;

    this.service = this.getOrAddService(this.platform.Service.Switch);
    this.service.setCharacteristic(Characteristic.Name, this.device.displayName);

    this.service.getCharacteristic(Characteristic.On)
      .onGet(() => this.isOn(this.snapshot()))
      .onSet(value => this.setOn(value));
  }

  private isOn(snapshot: SpaSnapshot): boolean {
    return snapshot.information.settingsSummary.powersaveTimer.mode > 1;
  }

  private async setOn(value: CharacteristicValue): Promise<void> {
    const mode = value ? (this.platform.config.highPowerSave ? 3 : 2) : 1;
    await this.performSet(`power save mode to ${mode}`, () => this.api.setPowerSave(this.spaId, mode));
  }

  protected update(snapshot: SpaSnapshot): void {
    this.service.updateCharacteristic(this.platform.Characteristic.On, this.isOn(snapshot));
  }

  protected setUnavailable(error: HapStatusError): void {
    this.service.updateCharacteristic(this.platform.Characteristic.On, error);
  }
}
