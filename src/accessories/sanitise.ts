import { CharacteristicValue, HapStatusError, PlatformAccessory, Service } from 'homebridge';
import { SpaAccessory } from './accessory.js';
import { SpaNETHomebridgePlatform } from '../platform.js';
import { SpaSnapshot } from '../types.js';

/**
 * Exposes the spa sanitise (clean) cycle as a HomeKit valve, showing the time remaining in the
 * cycle while it runs.
 */
export class SanitiseAccessory extends SpaAccessory {
  private readonly service: Service;

  constructor(platform: SpaNETHomebridgePlatform, accessory: PlatformAccessory) {
    super(platform, accessory);
    const { Characteristic } = this.platform;

    this.service = this.getOrAddService(this.platform.Service.Valve);
    this.service.setCharacteristic(Characteristic.Name, this.device.displayName);

    this.service.getCharacteristic(Characteristic.Active)
      .onGet(() => this.snapshot().dashboard.sanitiseOn ? 1 : 0)
      .onSet(value => this.setActive(value));

    this.service.getCharacteristic(Characteristic.InUse)
      .onGet(() => this.snapshot().dashboard.sanitiseOn ? 1 : 0);

    this.service.getCharacteristic(Characteristic.ValveType)
      .onGet(() => Characteristic.ValveType.SHOWER_HEAD);

    this.service.getCharacteristic(Characteristic.RemainingDuration)
      .onGet(() => this.remainingSeconds(this.snapshot()))
      .setProps({ minValue: 0, maxValue: 1200, minStep: 1 });
  }

  /**
   * The time remaining in the sanitise cycle, parsed from the dashboard status list, or 0 when the
   * spa is not sanitising.
   */
  private remainingSeconds(snapshot: SpaSnapshot): number {
    for (const item of snapshot.dashboard.statusList) {
      if (item.includes('Sanitise Cycle: ')) {
        const rawTime = item.replace('Sanitise Cycle: ', '').split(':');
        return Number(rawTime[0]) * 60 + Number(rawTime[1]);
      }
    }
    return 0;
  }

  private async setActive(value: CharacteristicValue): Promise<void> {
    const on = value === 1;
    await this.performSet(`sanitise cycle ${on ? 'on' : 'off'}`, () => this.api.setSanitise(this.spaId, on));
    this.service.updateCharacteristic(this.platform.Characteristic.InUse, on ? 1 : 0);
  }

  protected update(snapshot: SpaSnapshot): void {
    const { Characteristic } = this.platform;
    const on = snapshot.dashboard.sanitiseOn ? 1 : 0;
    this.service.updateCharacteristic(Characteristic.Active, on);
    this.service.updateCharacteristic(Characteristic.InUse, on);
    this.service.updateCharacteristic(Characteristic.RemainingDuration, this.remainingSeconds(snapshot));
  }

  protected setUnavailable(error: HapStatusError): void {
    const { Characteristic } = this.platform;
    this.service.updateCharacteristic(Characteristic.Active, error);
    this.service.updateCharacteristic(Characteristic.InUse, error);
  }
}
