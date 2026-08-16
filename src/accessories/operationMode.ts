import { PlatformAccessory } from 'homebridge';
import { SwitchGroupAccessory, SwitchOption } from './switchGroup.js';
import { SpaNETHomebridgePlatform } from '../platform.js';
import { SpaSnapshot } from '../types.js';

/**
 * An operation mode the spa can be in, pairing the SpaNET API's identifiers for the mode with the
 * switch shown in HomeKit.
 */
interface OperationMode extends SwitchOption {
  /** The mode name as reported by the information endpoint, e.g. 'NORM'. */
  code: string;
  /** The numeric mode used when selecting the mode via the API. */
  apiMode: number;
}

const OPERATION_MODES: OperationMode[] = [
  { key: 'NORM', code: 'NORM', apiMode: 1, label: 'Normal' },
  { key: 'ECON', code: 'ECON', apiMode: 2, label: 'Economy' },
  { key: 'AWAY', code: 'AWAY', apiMode: 3, label: 'Away' },
  { key: 'WEEK', code: 'WEEK', apiMode: 4, label: 'Week' },
];

/**
 * Exposes the spa operation mode as a group of four mutually exclusive HomeKit switches (Normal,
 * Economy, Away, Week). Turning one on selects that mode; the mode that is active cannot be
 * turned off directly, matching the spa's own behaviour.
 */
export class OperationModeAccessory extends SwitchGroupAccessory<OperationMode> {
  constructor(platform: SpaNETHomebridgePlatform, accessory: PlatformAccessory) {
    super(platform, accessory, OPERATION_MODES);
  }

  protected offOption(): OperationMode | undefined {
    return undefined;
  }

  protected isSelected(option: OperationMode, snapshot: SpaSnapshot): boolean {
    return snapshot.information.settingsSummary.operationMode === option.code;
  }

  protected select(option: OperationMode): Promise<void> {
    return this.api.setOperationMode(this.spaId, option.apiMode);
  }
}
