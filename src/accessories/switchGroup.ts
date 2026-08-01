import { CharacteristicValue, HapStatusError, PlatformAccessory, Service } from 'homebridge';
import { SpaAccessory } from './accessory.js';
import { SpaNETHomebridgePlatform } from '../platform.js';
import { SpaSnapshot } from '../types.js';

/**
 * One of the values a switch group offers, describing how that value appears in HomeKit.
 */
export interface SwitchOption {
  /**
   * Distinguishes this option's switch from the others in its group. The key forms part of the
   * HomeKit service's identity, so it must stay the same for the life of an option, independently
   * of how the spa happens to identify the value.
   */
  key: string;
  /** The switch name shown in HomeKit. */
  label: string;
}

/**
 * Base class for accessories presenting a spa setting that holds one of several values as a group
 * of mutually exclusive HomeKit switches, one per value. Turning a switch on applies its value and
 * turns the others off. Turning off the switch for the current value applies the setting's off
 * option where it has one, and is otherwise refused, the switch springing back on.
 */
export abstract class SwitchGroupAccessory<O extends SwitchOption> extends SpaAccessory {
  private readonly services: Service[];

  constructor(
    platform: SpaNETHomebridgePlatform,
    accessory: PlatformAccessory,
    private readonly options: readonly O[],
  ) {
    super(platform, accessory);

    this.services = this.options.map(option => this.optionService(option));
    this.removeOtherServices();

    this.options.forEach((option, index) => {
      this.services[index].getCharacteristic(this.platform.Characteristic.On)
        .onGet(() => this.isSelected(option, this.snapshot()))
        .onSet(value => this.setSelected(option, index, value));
    });
  }

  /**
   * The switch service representing an option, named so the Home app distinguishes it from the
   * other options in the group.
   */
  private optionService(option: O): Service {
    const subtype = `${this.device.deviceId}-${option.key}`;
    const service = this.accessory.getServiceById(this.platform.Service.Switch, subtype) ||
      this.accessory.addService(this.platform.Service.Switch, option.label, subtype);

    this.nameService(service, option.label);
    return service;
  }

  /**
   * Discard any service left on the accessory by an earlier version of the plugin that
   * represented this setting differently, so HomeKit is not left showing a stale control.
   */
  private removeOtherServices(): void {
    const ours = new Set<Service>(this.services);
    for (const service of [...this.accessory.services]) {
      if (service.UUID !== this.platform.Service.AccessoryInformation.UUID && !ours.has(service)) {
        this.accessory.removeService(service);
      }
    }
  }

  private async setSelected(option: O, index: number, value: CharacteristicValue): Promise<void> {
    const applied = value ? option : this.offOption();
    if (applied === undefined) {
      this.services[index].updateCharacteristic(this.platform.Characteristic.On, true);
      return;
    }

    await this.performSet(`${this.device.displayName} to ${applied.label}`, () => this.select(applied));
    this.services.forEach((service, otherIndex) => {
      if (otherIndex !== index || !value) {
        service.updateCharacteristic(this.platform.Characteristic.On, false);
      }
    });
  }

  /**
   * The option applied when the switch for the current option is turned off, or undefined if the
   * setting always holds one of its options and so cannot be turned off. The off option need not
   * be one of the group's switches.
   */
  protected abstract offOption(): O | undefined;

  /**
   * Whether an option is the setting's current value in the given spa state.
   */
  protected abstract isSelected(option: O, snapshot: SpaSnapshot): boolean;

  /**
   * Make an option the setting's current value on the spa.
   */
  protected abstract select(option: O): Promise<void>;

  protected update(snapshot: SpaSnapshot): void {
    this.options.forEach((option, index) => {
      this.services[index].updateCharacteristic(this.platform.Characteristic.On, this.isSelected(option, snapshot));
    });
  }

  protected setUnavailable(error: HapStatusError): void {
    for (const service of this.services) {
      service.updateCharacteristic(this.platform.Characteristic.On, error);
    }
  }
}
