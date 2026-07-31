import { CharacteristicValue, HapStatusError, PlatformAccessory, Service } from 'homebridge';
import { SpaAccessory } from './accessory.js';
import { SpaNETHomebridgePlatform } from '../platform.js';
import { SpaSnapshot } from '../types.js';

/**
 * Exposes the spa heater as a HomeKit thermostat: current and target water temperature, and the
 * heat pump mode (off, heat, cool, auto).
 */
export class HeaterAccessory extends SpaAccessory {
  private readonly service: Service;

  constructor(platform: SpaNETHomebridgePlatform, accessory: PlatformAccessory) {
    super(platform, accessory);
    const { Characteristic } = this.platform;

    this.service = this.getOrAddService(this.platform.Service.Thermostat);
    this.service.setCharacteristic(Characteristic.Name, this.device.displayName);

    this.service.getCharacteristic(Characteristic.CurrentHeatingCoolingState)
      .onGet(() => this.currentState(this.snapshot()));

    this.service.getCharacteristic(Characteristic.TargetHeatingCoolingState)
      .onGet(() => this.targetState(this.snapshot()))
      .onSet(value => this.setTargetState(value));

    this.service.getCharacteristic(Characteristic.CurrentTemperature)
      .onGet(() => this.snapshot().dashboard.currentTemperature / 10);

    this.service.getCharacteristic(Characteristic.TargetTemperature)
      .onGet(() => this.snapshot().dashboard.setTemperature / 10)
      .onSet(value => this.setTargetTemperature(value))
      .setProps({ minValue: 5, maxValue: 41, minStep: 0.2 });

    this.service.getCharacteristic(Characteristic.TemperatureDisplayUnits)
      .onGet(() => Characteristic.TemperatureDisplayUnits.CELSIUS)
      .setProps({ minValue: 0, maxValue: 0 });
  }

  /**
   * Whether the spa is currently idle (0), heating (1) or cooling (2).
   */
  private currentState(snapshot: SpaSnapshot): number {
    if (snapshot.information.informationStatus.heater === '0') {
      return this.platform.Characteristic.CurrentHeatingCoolingState.OFF;
    }
    return snapshot.dashboard.setTemperature >= snapshot.dashboard.currentTemperature
      ? this.platform.Characteristic.CurrentHeatingCoolingState.HEAT
      : this.platform.Characteristic.CurrentHeatingCoolingState.COOL;
  }

  /**
   * The configured heat pump mode mapped to HomeKit: off (0), heat (1), cool (2) or auto (3).
   */
  private targetState(snapshot: SpaSnapshot): number {
    const mode = snapshot.information.settingsSummary.heatPumpMode;
    return mode === '0' ? 3 : mode === '1' ? 1 : mode === '2' ? 2 : 0;
  }

  private async setTargetState(value: CharacteristicValue): Promise<void> {
    const mode = value === 0 ? 4 : value === 1 ? 2 : value === 2 ? 3 : 1;
    await this.performSet(`heat pump mode to ${mode}`, () => this.api.setHeatPumpMode(this.spaId, mode));
  }

  private async setTargetTemperature(value: CharacteristicValue): Promise<void> {
    const temperature = Math.round(value as number * 10);
    await this.performSet(`target temperature to ${value}`, () => this.api.setTemperature(this.spaId, temperature));
  }

  protected update(snapshot: SpaSnapshot): void {
    const { Characteristic } = this.platform;
    this.service.updateCharacteristic(Characteristic.CurrentHeatingCoolingState, this.currentState(snapshot));
    this.service.updateCharacteristic(Characteristic.TargetHeatingCoolingState, this.targetState(snapshot));
    this.service.updateCharacteristic(Characteristic.CurrentTemperature, snapshot.dashboard.currentTemperature / 10);
    this.service.updateCharacteristic(Characteristic.TargetTemperature, snapshot.dashboard.setTemperature / 10);
  }

  protected setUnavailable(error: HapStatusError): void {
    const { Characteristic } = this.platform;
    this.service.updateCharacteristic(Characteristic.CurrentHeatingCoolingState, error);
    this.service.updateCharacteristic(Characteristic.TargetHeatingCoolingState, error);
    this.service.updateCharacteristic(Characteristic.CurrentTemperature, error);
    this.service.updateCharacteristic(Characteristic.TargetTemperature, error);
  }
}
