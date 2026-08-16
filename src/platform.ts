import { API, Characteristic, DynamicPlatformPlugin, Logger, PlatformAccessory, PlatformConfig, Service } from 'homebridge';
import { PLATFORM_NAME, PLUGIN_NAME } from './settings.js';
import { SpaNETApi } from './api.js';
import { SpaPoller } from './poller.js';
import { SpaDeviceContext } from './accessories/accessory.js';
import { HeaterAccessory } from './accessories/heater.js';
import { JetAccessory } from './accessories/jet.js';
import { BlowerAccessory } from './accessories/blower.js';
import { LightsAccessory } from './accessories/lights.js';
import { LockAccessory } from './accessories/lock.js';
import { SanitiseAccessory } from './accessories/sanitise.js';
import { OperationModeAccessory } from './accessories/operationMode.js';
import { PowerSaveAccessory } from './accessories/powerSave.js';
import { SleepTimerAccessory } from './accessories/sleepTimer.js';

/**
 * SpaNET Homebridge Platform. Connects to the spa named in the user's config, registers an
 * accessory for each of the spa's components, and keeps them updated by polling the SpaNET API in
 * the background.
 */
export class SpaNETHomebridgePlatform implements DynamicPlatformPlugin {
  public readonly Service: typeof Service;
  public readonly Characteristic: typeof Characteristic;
  public readonly accessories: PlatformAccessory[] = [];

  public readonly spanet: SpaNETApi;
  public poller?: SpaPoller;
  public spaId = 0;

  constructor(
    public readonly log: Logger,
    public readonly config: PlatformConfig,
    public readonly api: API,
  ) {
    this.Service = api.hap.Service;
    this.Characteristic = api.hap.Characteristic;
    this.spanet = new SpaNETApi(log);

    this.api.on('didFinishLaunching', () => {
      this.discoverDevices().catch(error => {
        this.log.error('Failed to set up spa:', error instanceof Error ? error.message : error);
        this.log.warn('SpaNET plugin inactive. Please address the specified issue and restart Homebridge to re-attempt setup.');
      });
    });
  }

  /**
   * This function is invoked when homebridge restores cached accessories from disk at startup.
   */
  configureAccessory(accessory: PlatformAccessory): void {
    this.log.info('Loading accessory from cache:', accessory.displayName);
    this.accessories.push(accessory);
  }

  /**
   * Log in to the SpaNET API, locate the configured spa and register an accessory for each of its
   * components, then start the background poller that keeps the accessories updated.
   */
  private async discoverDevices(): Promise<void> {
    const { email, password, spaName } = this.config;
    if (!email || !password || !spaName) {
      this.log.error('Email, password and/or spa name not provided. Please configure the homebridge-spanet plugin.');
      return;
    }

    try {
      await this.spanet.login(email, password);
    } catch (error) {
      throw new Error('Unable to login with the details provided. Please ensure that you have the correct email and password.', { cause: error });
    }

    const devices = await this.spanet.devices();
    const spa = devices.find(device => device.name === spaName);
    if (spa === undefined) {
      const available = devices.map(device => `"${device.name}"`).join(', ') || 'none';
      throw new Error(`The spa "${spaName}" does not exist on this SpaLINK account (available: ${available}).`);
    }
    this.spaId = spa.id;

    // The spa's less commonly used controls are exposed unless the configuration opts out of them
    const expose = {
      keypadLock: this.config.showKeypadLock !== false,
      powerSave: this.config.showPowerSave !== false,
      sleepTimers: this.config.showSleepTimers !== false,
    };

    this.log.info('Logged in successfully, fetching data for %s...', spaName);
    const [pumpsAndBlower, lights, sleepTimers] = await Promise.all([
      this.spanet.pumpsAndBlower(this.spaId),
      this.spanet.lightDetails(this.spaId),
      expose.sleepTimers ? this.spanet.sleepTimers(this.spaId) : [],
    ]);

    this.log.debug('Pumps and blower: %s', JSON.stringify(pumpsAndBlower));
    this.log.debug('Sleep timers: %s', JSON.stringify(sleepTimers));

    const spaDevices: SpaDeviceContext[] = [
      {
        deviceId: 'spanet.thermostat.heaterpump',
        displayName: 'Heater',
        deviceClass: 'Thermostat',
      },
      {
        deviceId: 'spanet.pump.blower',
        displayName: 'Blower',
        deviceClass: 'Blower',
        apiId: pumpsAndBlower.blower.id,
      },
      {
        deviceId: 'spanet.light.lights',
        displayName: 'Lights',
        deviceClass: 'Lights',
        apiId: lights.lightId,
      },
      ...(expose.keypadLock ? [{
        deviceId: 'spanet.lockmechanism.keypadlock',
        displayName: 'Keypad Lock',
        deviceClass: 'Lock',
      }] : []),
      {
        deviceId: 'spanet.valve.sanitise',
        displayName: 'Clean',
        deviceClass: 'Sanitise',
      },
      {
        deviceId: 'spanet.controlswitch.operationmode',
        displayName: 'Operation Mode',
        deviceClass: 'ModeSwitch',
      },
      ...(expose.powerSave ? [{
        deviceId: 'spanet.controlswitch.powersave',
        displayName: 'Power Save',
        deviceClass: 'PowerSwitch',
      }] : []),
    ];

    for (const pump of pumpsAndBlower.pumps) {
      // A pump numbered -1 is the heater pump, which is represented by the Heater thermostat above
      if (pump.pumpNumber !== -1) {
        spaDevices.push({
          deviceId: 'spanet.pump.pump' + pump.pumpNumber,
          displayName: 'Jet ' + pump.pumpNumber,
          deviceClass: 'Valve',
          apiId: pump.id,
        });
      }
    }

    for (const sleepTimer of sleepTimers) {
      spaDevices.push({
        deviceId: 'spanet.controlswitch.sleeptimer' + sleepTimer.timerNumber,
        displayName: 'Sleep Timer ' + sleepTimer.timerNumber,
        deviceClass: 'SleepSwitch',
        apiId: sleepTimer.id,
      });
    }

    this.poller = new SpaPoller(this.spanet, this.spaId, this.log, expose.sleepTimers);

    const validUUIDs = new Set<string>();
    for (const device of spaDevices) {
      const uuid = this.api.hap.uuid.generate(device.deviceId);
      validUUIDs.add(uuid);
      const existingAccessory = this.accessories.find(accessory => accessory.UUID === uuid);

      if (existingAccessory) {
        existingAccessory.context.device = device;
        existingAccessory.displayName = device.displayName;
        this.api.updatePlatformAccessories([existingAccessory]);
        this.createAccessoryHandler(existingAccessory);
      } else {
        this.log.info('Adding new accessory:', device.displayName);
        const accessory = new this.api.platformAccessory(device.displayName, uuid);
        accessory.context.device = device;
        this.createAccessoryHandler(accessory);
        this.api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
      }
    }

    // Remove cached accessories that no longer correspond to a spa component
    const staleAccessories = this.accessories.filter(accessory => !validUUIDs.has(accessory.UUID));
    if (staleAccessories.length > 0) {
      for (const accessory of staleAccessories) {
        this.log.info('Removing stale accessory:', accessory.displayName);
      }
      this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, staleAccessories);
    }

    this.poller.start();
  }

  private createAccessoryHandler(accessory: PlatformAccessory): void {
    const device: SpaDeviceContext = accessory.context.device;
    switch (device.deviceClass) {
      case 'Thermostat':
        new HeaterAccessory(this, accessory);
        break;
      case 'Valve':
        new JetAccessory(this, accessory);
        break;
      case 'Blower':
        new BlowerAccessory(this, accessory);
        break;
      case 'Lights':
        new LightsAccessory(this, accessory);
        break;
      case 'Lock':
        new LockAccessory(this, accessory);
        break;
      case 'Sanitise':
        new SanitiseAccessory(this, accessory);
        break;
      case 'ModeSwitch':
        new OperationModeAccessory(this, accessory);
        break;
      case 'PowerSwitch':
        new PowerSaveAccessory(this, accessory);
        break;
      case 'SleepSwitch':
        new SleepTimerAccessory(this, accessory);
        break;
      default:
        this.log.warn('Unknown device class for accessory:', device.deviceClass);
        break;
    }
  }
}
