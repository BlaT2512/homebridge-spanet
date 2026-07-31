import { CharacteristicValue, HapStatusError, PlatformAccessory, Service } from 'homebridge';
import { SpaAccessory } from './accessory.js';
import { SpaNETHomebridgePlatform } from '../platform.js';
import { Pump, SpaSnapshot } from '../types.js';

/**
 * Exposes a spa jet pump as a HomeKit valve with on/off control and the spa-wide jet timeout as
 * the valve duration.
 */
export class JetAccessory extends SpaAccessory {
  private readonly service: Service;

  constructor(platform: SpaNETHomebridgePlatform, accessory: PlatformAccessory) {
    super(platform, accessory);
    const { Characteristic } = this.platform;

    this.service = this.getOrAddService(this.platform.Service.Valve);
    this.service.setCharacteristic(Characteristic.Name, this.device.displayName);

    this.service.getCharacteristic(Characteristic.Active)
      .onGet(() => this.isOn(this.snapshot()) ? 1 : 0)
      .onSet(value => this.setActive(value));

    this.service.getCharacteristic(Characteristic.InUse)
      .onGet(() => this.isOn(this.snapshot()) ? 1 : 0);

    this.service.getCharacteristic(Characteristic.ValveType)
      .onGet(() => Characteristic.ValveType.SHOWER_HEAD);

    this.service.getCharacteristic(Characteristic.SetDuration)
      .onGet(() => this.timeoutSeconds(this.snapshot()))
      .onSet(value => this.setTimeout(value))
      .setProps({ minValue: 0, maxValue: 3600, minStep: 60 });
  }

  private pump(snapshot: SpaSnapshot): Pump {
    const pump = snapshot.pumpsAndBlower.pumps.find(candidate => candidate.id === this.device.apiId);
    if (pump === undefined) {
      throw this.commFailure();
    }
    return pump;
  }

  private isOn(snapshot: SpaSnapshot): boolean {
    return this.pump(snapshot).pumpStatus === 'on';
  }

  private timeoutSeconds(snapshot: SpaSnapshot): number {
    return Number(snapshot.information.settingsSummary.pumpTimeOut) * 60;
  }

  private async setActive(value: CharacteristicValue): Promise<void> {
    const on = value === 1;
    const pumpVariableSpeed = this.platform.poller?.latest !== undefined ? this.pump(this.platform.poller.latest).pumpVariableSpeed : 0;
    await this.performSet(`jet ${on ? 'on' : 'off'}`, () => this.api.setPump(this.device.apiId!, this.spaId, on, pumpVariableSpeed));
    this.service.updateCharacteristic(this.platform.Characteristic.InUse, on ? 1 : 0);
  }

  private async setTimeout(value: CharacteristicValue): Promise<void> {
    const minutes = value as number / 60;
    await this.performSet(`jet timeout to ${minutes} minutes`, () => this.api.setPumpTimeout(this.spaId, minutes));
  }

  protected update(snapshot: SpaSnapshot): void {
    const { Characteristic } = this.platform;
    const on = this.isOn(snapshot) ? 1 : 0;
    this.service.updateCharacteristic(Characteristic.Active, on);
    this.service.updateCharacteristic(Characteristic.InUse, on);
    this.service.updateCharacteristic(Characteristic.SetDuration, this.timeoutSeconds(snapshot));
  }

  protected setUnavailable(error: HapStatusError): void {
    const { Characteristic } = this.platform;
    this.service.updateCharacteristic(Characteristic.Active, error);
    this.service.updateCharacteristic(Characteristic.InUse, error);
  }
}
