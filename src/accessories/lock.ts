import { CharacteristicValue, HapStatusError, PlatformAccessory, Service } from 'homebridge';
import { SpaAccessory } from './accessory.js';
import { SpaNETHomebridgePlatform } from '../platform.js';
import { SpaSnapshot } from '../types.js';

/**
 * Exposes the spa keypad lock as a HomeKit lock mechanism. Locking uses either partial or full
 * keypad lock mode depending on the platform's fullLock configuration.
 */
export class LockAccessory extends SpaAccessory {
  private readonly service: Service;

  constructor(platform: SpaNETHomebridgePlatform, accessory: PlatformAccessory) {
    super(platform, accessory);
    const { Characteristic } = this.platform;

    this.service = this.getOrAddService(this.platform.Service.LockMechanism);
    this.service.setCharacteristic(Characteristic.Name, this.device.displayName);

    this.service.getCharacteristic(Characteristic.LockCurrentState)
      .onGet(() => this.lockState(this.snapshot()));

    this.service.getCharacteristic(Characteristic.LockTargetState)
      .onGet(() => this.lockState(this.snapshot()))
      .onSet(value => this.setLockState(value));
  }

  private lockState(snapshot: SpaSnapshot): number {
    return snapshot.information.informationStatus.keylock === '1' ? 1 : 0;
  }

  private async setLockState(value: CharacteristicValue): Promise<void> {
    const locking = value as number !== 0;
    const lockMode = locking ? (this.platform.config.fullLock ? 3 : 2) : 1;
    await this.performSet(`keypad lock ${locking ? 'on' : 'off'}`, () => this.api.setLock(this.spaId, lockMode));
    this.service.updateCharacteristic(this.platform.Characteristic.LockCurrentState, value);
  }

  protected update(snapshot: SpaSnapshot): void {
    const { Characteristic } = this.platform;
    const state = this.lockState(snapshot);
    this.service.updateCharacteristic(Characteristic.LockCurrentState, state);
    this.service.updateCharacteristic(Characteristic.LockTargetState, state);
  }

  protected setUnavailable(error: HapStatusError): void {
    const { Characteristic } = this.platform;
    this.service.updateCharacteristic(Characteristic.LockCurrentState, error);
    this.service.updateCharacteristic(Characteristic.LockTargetState, error);
  }
}
