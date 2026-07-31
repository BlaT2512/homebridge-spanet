import { CharacteristicValue, HapStatusError, PlatformAccessory, Service } from 'homebridge';
import { SpaAccessory } from './accessory.js';
import { SpaNETHomebridgePlatform } from '../platform.js';
import { SpaSnapshot } from '../types.js';

/**
 * One of the spa's preset light colours, pairing the SpaNET API's colour name with the HSB
 * representation shown in HomeKit.
 */
interface SpaColour {
  name: string;
  hue: number;
  saturation: number;
  brightness: number;
}

const SPA_COLOURS: SpaColour[] = [
  { name: 'green', hue: 140, saturation: 50, brightness: 60 },
  { name: 'blue', hue: 216, saturation: 73, brightness: 65 },
  { name: 'teal', hue: 176, saturation: 50, brightness: 70 },
  { name: 'purple', hue: 233, saturation: 30, brightness: 82 },
  { name: 'red', hue: 352, saturation: 67, brightness: 80 },
  { name: 'pink', hue: 330, saturation: 70, brightness: 82 },
  { name: 'white', hue: 0, saturation: 0, brightness: 100 },
  { name: 'lime', hue: 75, saturation: 58, brightness: 96 },
  { name: 'orange', hue: 22, saturation: 64, brightness: 92 },
];

/**
 * Exposes the spa lights as a HomeKit lightbulb with on/off control, five brightness steps, and
 * colour control that snaps to the nearest of the spa's preset colours.
 */
export class LightsAccessory extends SpaAccessory {
  private readonly service: Service;
  private pendingHue?: number;
  private pendingSaturation?: number;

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

    this.service.getCharacteristic(Characteristic.Hue)
      .onGet(() => this.colour(this.snapshot())?.hue ?? 0)
      .onSet(value => {
        this.pendingHue = value as number;
        this.debounce('colour', () => this.setColour());
      });

    this.service.getCharacteristic(Characteristic.Saturation)
      .onGet(() => this.colour(this.snapshot())?.saturation ?? 0)
      .onSet(value => {
        this.pendingSaturation = value as number;
        this.debounce('colour', () => this.setColour());
      });
  }

  /**
   * The spa's current preset colour, or undefined if the spa reports a colour name this plugin
   * doesn't know.
   */
  private colour(snapshot: SpaSnapshot): SpaColour | undefined {
    return SPA_COLOURS.find(colour => colour.name === snapshot.lights.lightColour);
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

  /**
   * Apply the hue/saturation most recently requested by HomeKit, snapping to the nearest of the
   * spa's preset colours. Hue and saturation usually arrive as a pair in quick succession, so
   * this runs debounced and combines whichever components are pending with the current colour.
   */
  private async setColour(): Promise<void> {
    const current = this.platform.poller?.latest !== undefined ? this.colour(this.platform.poller.latest) : undefined;
    const hue = this.pendingHue ?? current?.hue ?? 0;
    const saturation = this.pendingSaturation ?? current?.saturation ?? 0;
    this.pendingHue = undefined;
    this.pendingSaturation = undefined;

    const target = LightsAccessory.closestColour(hue, saturation);
    await this.performSet(`lights colour to ${target.name}`, () => this.api.setLightColour(this.device.apiId!, this.spaId, target.name));
    this.service.updateCharacteristic(this.platform.Characteristic.Hue, target.hue);
    this.service.updateCharacteristic(this.platform.Characteristic.Saturation, target.saturation);
  }

  /**
   * The preset colour closest to the given hue and saturation, measured by Euclidean distance
   * with hue distance wrapping around the colour wheel.
   */
  private static closestColour(hue: number, saturation: number): SpaColour {
    let closest = SPA_COLOURS[0];
    let minDistance = Infinity;
    for (const colour of SPA_COLOURS) {
      const rawHueDelta = Math.abs(hue - colour.hue);
      const hueDelta = Math.min(rawHueDelta, 360 - rawHueDelta);
      const saturationDelta = saturation - colour.saturation;
      const distance = Math.sqrt(hueDelta ** 2 + saturationDelta ** 2);
      if (distance < minDistance) {
        minDistance = distance;
        closest = colour;
      }
    }
    return closest;
  }

  protected update(snapshot: SpaSnapshot): void {
    const { Characteristic } = this.platform;
    this.service.updateCharacteristic(Characteristic.On, snapshot.lights.lightOn);
    this.service.updateCharacteristic(Characteristic.Brightness, snapshot.lights.lightBrightness * 20);
    const colour = this.colour(snapshot);
    if (colour !== undefined) {
      this.service.updateCharacteristic(Characteristic.Hue, colour.hue);
      this.service.updateCharacteristic(Characteristic.Saturation, colour.saturation);
    }
  }

  protected setUnavailable(error: HapStatusError): void {
    const { Characteristic } = this.platform;
    this.service.updateCharacteristic(Characteristic.On, error);
    this.service.updateCharacteristic(Characteristic.Brightness, error);
  }
}
