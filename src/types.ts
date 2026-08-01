/**
 * Shapes of the SpaNET cloud API responses that this plugin consumes. Only the fields the plugin
 * reads are declared; the API returns more.
 */

/**
 * A spa registered to a SpaLINK account.
 */
export interface SpaDevice {
  id: number;
  name: string;
}

/**
 * A spa jet pump. A pump with pumpNumber -1 represents the heater pump rather than a jet.
 */
export interface Pump {
  id: number;
  pumpNumber: number;
  pumpStatus: string;
  pumpVariableSpeed: number;
}

/**
 * The spa air blower. blowerVariableSpeed ranges 1-5.
 */
export interface Blower {
  id: number;
  blowerStatus: string;
  blowerVariableSpeed: number;
}

export interface PumpsAndBlower {
  pumps: Pump[];
  blower: Blower;
}

/**
 * The spa lights. lightBrightness ranges 1-5, lightColour is one of the spa's preset colour names.
 */
export interface LightDetails {
  lightId: number;
  lightOn: boolean;
  lightBrightness: number;
  lightColour: string;
}

/**
 * The spa dashboard summary. Temperatures are in tenths of a degree Celsius.
 */
export interface Dashboard {
  currentTemperature: number;
  setTemperature: number;
  sanitiseOn: boolean;
  statusList: string[];
}

/**
 * A sleep timer configured on the spa.
 */
export interface SleepTimerSetting {
  id: number;
  timerNumber: number;
  daysHex: number;
  isEnabled: boolean;
}

export interface PowerSaveTimer {
  mode: number;
}

/**
 * Live status flags reported by the spa controller. Values are numeric strings, e.g. heater '0'
 * when the heater is idle and keylock '1' when the keypad is locked.
 */
export interface InformationStatus {
  heater: string;
  keylock: string;
}

/**
 * Persistent settings reported by the spa controller. heatPumpMode is a numeric string
 * ('0' auto, '1' heat, '2' cool, '3' off) and pumpTimeOut is in minutes.
 */
export interface SettingsSummary {
  operationMode: string;
  heatPumpMode: string;
  powersaveTimer: PowerSaveTimer;
  pumpTimeOut: number | string;
}

/**
 * The spa information summary combining live status and settings.
 */
export interface Information {
  informationStatus: InformationStatus;
  settingsSummary: SettingsSummary;
}

/**
 * A consistent view of all spa state the plugin polls for, captured in one refresh cycle. Use this
 * to read current spa state rather than requesting individual endpoints.
 */
export interface SpaSnapshot {
  information: Information;
  dashboard: Dashboard;
  pumpsAndBlower: PumpsAndBlower;
  lights: LightDetails;
  /** Empty when the poller has been told the spa's sleep timers are not in use. */
  sleepTimers: SleepTimerSetting[];
}
