import { HapStatusError, PlatformAccessory, Service, WithUUID } from 'homebridge';
import { SpaNETHomebridgePlatform } from '../platform.js';
import { SpaNETApi } from '../api.js';
import { SpaSnapshot } from '../types.js';

/**
 * The device descriptor stored in an accessory's context, identifying which spa component the
 * accessory represents and, where applicable, the component's id in the SpaNET API.
 */
export interface SpaDeviceContext {
  deviceId: string;
  displayName: string;
  deviceClass: string;
  apiId?: number;
}

/**
 * Base class for spa accessories. Wires the accessory into the platform's polling cycle so
 * subclasses receive pushed state snapshots and unreachability notifications, and provides shared
 * helpers for reading the latest spa state, performing control requests, and reporting
 * communication failures to HomeKit.
 */
export abstract class SpaAccessory {
  private debounceTimers = new Map<string, NodeJS.Timeout>();

  constructor(
    protected readonly platform: SpaNETHomebridgePlatform,
    protected readonly accessory: PlatformAccessory,
  ) {
    this.accessory.getService(this.platform.Service.AccessoryInformation)!
      .setCharacteristic(this.platform.Characteristic.Manufacturer, 'SpaNET')
      .setCharacteristic(this.platform.Characteristic.Model, this.device.deviceId)
      .setCharacteristic(this.platform.Characteristic.SerialNumber, this.device.deviceId)
      .setCharacteristic(this.platform.Characteristic.Name, this.device.displayName);

    this.platform.poller?.onUpdate(snapshot => this.update(snapshot));
    this.platform.poller?.onUnreachable(() => this.setUnavailable(this.commFailure()));
  }

  protected get device(): SpaDeviceContext {
    return this.accessory.context.device;
  }

  protected get spaId(): number {
    return this.platform.spaId;
  }

  protected get api(): SpaNETApi {
    return this.platform.spanet;
  }

  /**
   * The latest spa state snapshot. Throws a HAP communication failure if the spa has not been
   * reached yet or is currently unreachable, which HomeKit displays as "No Response". Reading a
   * snapshot counts as HomeKit activity, keeping the poller on its fast cadence.
   */
  protected snapshot(): SpaSnapshot {
    this.platform.poller?.noteActivity();
    const snapshot = this.platform.poller?.latest;
    if (snapshot === undefined) {
      throw this.commFailure();
    }
    return snapshot;
  }

  protected commFailure(): HapStatusError {
    return new this.platform.api.hap.HapStatusError(this.platform.api.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
  }

  /**
   * Perform a control request against the spa, scheduling a prompt state refresh on success so
   * HomeKit converges on the authoritative state. Failures are logged and re-thrown as a HAP
   * communication failure.
   */
  protected async performSet(description: string, action: () => Promise<unknown>): Promise<void> {
    try {
      await action();
    } catch (error) {
      this.platform.log.error(`Failed to ${description}:`, error instanceof Error ? error.message : error);
      throw this.commFailure();
    }
    this.platform.log.debug(`Set ${description}`);
    this.platform.poller?.requestRefresh();
  }

  /**
   * Run an action after a quiet period, replacing any pending action scheduled under the same key.
   * Use for characteristics that HomeKit emits in rapid bursts, such as brightness sliders.
   */
  protected debounce(key: string, action: () => void, timeout = 500): void {
    const existing = this.debounceTimers.get(key);
    if (existing !== undefined) {
      clearTimeout(existing);
    }
    this.debounceTimers.set(key, setTimeout(action, timeout));
  }

  protected getOrAddService(type: WithUUID<typeof Service> & (new () => Service)): Service {
    return this.accessory.getService(type) || this.accessory.addService(new type());
  }

  /**
   * Give a service the name HomeKit shows for it. Naming every service matters where an accessory
   * has more than one, and lets a renamed accessory reach the Home app rather than keeping the
   * name it was first paired under.
   */
  protected nameService(service: Service, name: string): void {
    const { Characteristic } = this.platform;
    service.setCharacteristic(Characteristic.Name, name);
    // The Home app takes a service's name from ConfiguredName, and only falls back to Name
    service.addOptionalCharacteristic(Characteristic.ConfiguredName);
    service.setCharacteristic(Characteristic.ConfiguredName, name);
  }

  /**
   * Apply a fresh spa state snapshot to this accessory's characteristics.
   */
  protected abstract update(snapshot: SpaSnapshot): void;

  /**
   * Mark this accessory's readable characteristics as being in error, shown in HomeKit as
   * "No Response", because the spa cannot be contacted.
   */
  protected abstract setUnavailable(error: HapStatusError): void;
}
