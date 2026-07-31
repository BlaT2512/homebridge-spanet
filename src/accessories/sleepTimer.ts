import { CharacteristicValue, HapStatusError, PlatformAccessory, Service } from 'homebridge';
import { SpaAccessory } from './accessory.js';
import { SpaNETHomebridgePlatform } from '../platform.js';
import { SleepTimerSetting, SpaSnapshot } from '../types.js';

/**
 * Exposes one of the spa's sleep timers as a HomeKit switch that enables or disables the timer,
 * preserving the timer's configured schedule.
 */
export class SleepTimerAccessory extends SpaAccessory {
  private readonly service: Service;

  constructor(platform: SpaNETHomebridgePlatform, accessory: PlatformAccessory) {
    super(platform, accessory);
    const { Characteristic } = this.platform;

    this.service = this.getOrAddService(this.platform.Service.Switch);
    this.service.setCharacteristic(Characteristic.Name, this.device.displayName);

    this.service.getCharacteristic(Characteristic.On)
      .onGet(() => this.timer(this.snapshot()).isEnabled)
      .onSet(value => this.setOn(value));
  }

  private timer(snapshot: SpaSnapshot): SleepTimerSetting {
    const timer = snapshot.information.settingsSummary.sleepTimers.find(candidate => candidate.id === this.device.apiId);
    if (timer === undefined) {
      throw this.commFailure();
    }
    return timer;
  }

  private async setOn(value: CharacteristicValue): Promise<void> {
    const timer = this.timer(this.snapshot());
    const enabled = value as boolean;
    await this.performSet(`sleep timer ${enabled ? 'on' : 'off'}`,
      () => this.api.setSleepTimer(timer.id, this.spaId, timer.daysHex, enabled));
  }

  protected update(snapshot: SpaSnapshot): void {
    const timer = snapshot.information.settingsSummary.sleepTimers.find(candidate => candidate.id === this.device.apiId);
    if (timer !== undefined) {
      this.service.updateCharacteristic(this.platform.Characteristic.On, timer.isEnabled);
    }
  }

  protected setUnavailable(error: HapStatusError): void {
    this.service.updateCharacteristic(this.platform.Characteristic.On, error);
  }
}
