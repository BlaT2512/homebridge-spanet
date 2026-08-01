import axios, { AxiosInstance } from 'axios';
import axiosRetry from 'axios-retry';
import { randomUUID } from 'node:crypto';
import { Logger } from 'homebridge';
import { Dashboard, Information, LightDetails, PumpsAndBlower, SleepTimerSetting, SpaDevice } from './types.js';

/**
 * The OAuth tokens for an authenticated SpaNET session, together they describe everything needed
 * to authorise and renew API access.
 */
interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  /** Epoch milliseconds at which the access token expires. */
  expiresAt: number;
}

interface Credentials {
  email: string;
  password: string;
}

const AUTH_PATHS = ['/Login/Authenticate', '/OAuth/Token'];

/**
 * Client for the SpaNET cloud API. Handles authentication, proactive access-token renewal,
 * rate-limit aware retries, and exposes typed methods for the spa endpoints the plugin uses.
 * Call login() once before any other method; the client keeps the session fresh from then on.
 */
export class SpaNETApi {
  private readonly client: AxiosInstance;
  private readonly userDeviceId = randomUUID();
  private credentials?: Credentials;
  private tokens?: AuthTokens;
  private refreshInFlight?: Promise<void>;
  private rateLimitResetsAt = 0;

  constructor(private readonly log: Logger) {
    this.client = axios.create({
      baseURL: 'https://app.spanet.net.au/api',
      timeout: 10000,
      headers: { 'User-Agent': 'SpaNET/2 CFNetwork/1465.1 Darwin/23.0.0' },
      validateStatus: status => status === 200,
    });

    axiosRetry(this.client, {
      retries: 5,
      retryCondition: error => {
        if (error.response === undefined || AUTH_PATHS.some(path => error.config?.url?.startsWith(path))) {
          return false;
        }
        return error.response.status === 429 || error.response.status === 401;
      },
      shouldResetTimeout: true,
      retryDelay: retryCount => {
        const now = Date.now();
        if (this.rateLimitResetsAt > now + 100 && retryCount < 4) {
          this.log.debug('API retry number %d, waiting %dms for rate limit reset', retryCount, this.rateLimitResetsAt - now);
          return this.rateLimitResetsAt - now;
        }
        this.log.debug('API retry number %d, waiting %dms', retryCount, 1000 * retryCount);
        return 1000 * retryCount;
      },
      onRetry: async (_, error) => {
        if (error.response?.status === 401) {
          try {
            await this.refreshTokens();
          } catch (refreshError) {
            this.log.error('Failed to refresh auth token:', refreshError instanceof Error ? refreshError.message : refreshError);
          }
        }
      },
    });

    // Renew the access token shortly before it expires and attach it to every authenticated request
    this.client.interceptors.request.use(async config => {
      if (this.tokens !== undefined && !AUTH_PATHS.some(path => config.url?.startsWith(path))) {
        if (this.tokens.expiresAt <= Date.now() + 60000) {
          try {
            await this.refreshTokens();
          } catch (error) {
            this.log.debug('Proactive token refresh failed, continuing with existing token');
          }
        }
        config.headers.Authorization = `Bearer ${this.tokens.accessToken}`;
      }
      return config;
    });

    this.client.interceptors.response.use(response => {
      if (response.headers['x-rate-limit-reset'] !== undefined) {
        this.rateLimitResetsAt = Date.parse(response.headers['x-rate-limit-reset']);
      }
      return response;
    }, error => {
      // The API explains a rejected request in the response body, which is otherwise lost
      if (axios.isAxiosError(error) && error.response !== undefined) {
        const body = typeof error.response.data === 'string' ? error.response.data : JSON.stringify(error.response.data);
        error.message = `${error.message} (${error.config?.method?.toUpperCase()} ${error.config?.url}): ${body}`;
      }
      return Promise.reject(error);
    });
  }

  /**
   * Authenticate with a SpaLINK account. The credentials are retained so the session can be
   * re-established if token renewal fails later in the session's life.
   */
  async login(email: string, password: string): Promise<void> {
    this.credentials = { email, password };
    await this.authenticate(this.credentials);
  }

  private async authenticate(credentials: Credentials): Promise<void> {
    const response = await this.client.post('/Login/Authenticate', {
      email: credentials.email,
      password: credentials.password,
      userDeviceId: this.userDeviceId,
      language: 'en',
    });
    this.tokens = this.tokensFrom(response.data);
  }

  private async refreshTokens(): Promise<void> {
    if (this.refreshInFlight === undefined) {
      this.refreshInFlight = this.doRefreshTokens().finally(() => {
        this.refreshInFlight = undefined;
      });
    }
    return this.refreshInFlight;
  }

  private async doRefreshTokens(): Promise<void> {
    if (this.tokens !== undefined) {
      try {
        const response = await this.client.post('/OAuth/Token', {
          refreshToken: this.tokens.refreshToken,
          userDeviceId: this.userDeviceId,
        });
        this.tokens = this.tokensFrom(response.data);
        return;
      } catch (error) {
        this.log.debug('Refresh token exchange failed, re-authenticating with stored credentials');
      }
    }
    if (this.credentials === undefined) {
      throw new Error('Not logged in');
    }
    await this.authenticate(this.credentials);
  }

  private tokensFrom(data: { access_token: string; refresh_token: string }): AuthTokens {
    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresAt: SpaNETApi.tokenExpiry(data.access_token) ?? Date.now() + 55 * 60000,
    };
  }

  /**
   * Extract the expiry time from a JWT access token, or undefined if it cannot be parsed.
   */
  private static tokenExpiry(token: string): number | undefined {
    try {
      const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64').toString());
      return typeof payload.exp === 'number' ? payload.exp * 1000 : undefined;
    } catch (error) {
      return undefined;
    }
  }

  /**
   * The spas linked to the authenticated account.
   */
  async devices(): Promise<SpaDevice[]> {
    return (await this.client.get('/Devices')).data.devices;
  }

  async information(spaId: number): Promise<Information> {
    return (await this.client.get(`/Information/${spaId}`)).data.information;
  }

  async dashboard(spaId: number): Promise<Dashboard> {
    return (await this.client.get(`/Dashboard/${spaId}`)).data;
  }

  async pumpsAndBlower(spaId: number): Promise<PumpsAndBlower> {
    return (await this.client.get(`/PumpsAndBlower/Get/${spaId}`)).data.pumpAndBlower;
  }

  async lightDetails(spaId: number): Promise<LightDetails> {
    return (await this.client.get(`/Lights/GetLightDetails/${spaId}`)).data;
  }

  async sleepTimers(spaId: number): Promise<SleepTimerSetting[]> {
    return (await this.client.get(`/SleepTimers/${spaId}`)).data;
  }

  /**
   * Set a jet pump on or off, preserving its configured variable speed.
   */
  async setPump(pumpId: number, spaId: number, on: boolean, pumpVariableSpeed: number): Promise<void> {
    await this.client.put(`/PumpsAndBlower/SetPump/${pumpId}`, {
      deviceId: spaId,
      modeId: on ? 1 : 2,
      pumpVariableSpeed,
    });
  }

  /**
   * Set the blower on or off at the given speed (1-5).
   */
  async setBlower(blowerId: number, spaId: number, on: boolean, speed: number): Promise<void> {
    await this.client.put(`/PumpsAndBlower/SetBlower/${blowerId}`, {
      deviceId: spaId,
      modeId: on ? 2 : 1,
      speed,
    });
  }

  async setLightStatus(lightId: number, spaId: number, on: boolean): Promise<void> {
    await this.client.put(`/Lights/SetLightStatus/${lightId}`, {
      deviceId: spaId,
      on,
    });
  }

  /**
   * Set the lights brightness (1-5).
   */
  async setLightBrightness(lightId: number, spaId: number, brightness: number): Promise<void> {
    await this.client.put(`/Lights/SetLightBrightness/${lightId}`, {
      deviceId: spaId,
      brightness,
    });
  }

  /**
   * Set the lights to one of the spa's preset colour names.
   */
  async setLightColour(lightId: number, spaId: number, colour: string): Promise<void> {
    await this.client.put(`/Lights/SetLightColour/${lightId}`, {
      deviceId: spaId,
      colour,
    });
  }

  /**
   * Set the operation mode (1 normal, 2 economy, 3 away, 4 week).
   */
  async setOperationMode(spaId: number, mode: number): Promise<void> {
    await this.client.put(`/Settings/OperationMode/${spaId}`, { mode });
  }

  /**
   * Set the power save mode (1 off, 2 low, 3 high).
   */
  async setPowerSave(spaId: number, mode: number): Promise<void> {
    await this.client.put(`/Settings/PowerSave/${spaId}`, { mode });
  }

  async setSanitise(spaId: number, on: boolean): Promise<void> {
    await this.client.put(`/Settings/SanitiseStatus/${spaId}`, { on });
  }

  async setSleepTimer(timerId: number, spaId: number, daysHex: number, isEnabled: boolean): Promise<void> {
    await this.client.put(`/SleepTimers/${timerId}`, {
      deviceId: spaId,
      daysHex,
      isEnabled,
    });
  }

  /**
   * Set the keypad lock mode (1 off, 2 partial, 3 full).
   */
  async setLock(spaId: number, lockMode: number): Promise<void> {
    await this.client.put(`/Settings/Lock/${spaId}`, { lockMode });
  }

  /**
   * Set the target water temperature in tenths of a degree Celsius.
   */
  async setTemperature(spaId: number, temperature: number): Promise<void> {
    await this.client.put(`/Dashboard/${spaId}`, { temperature });
  }

  /**
   * Set the heat pump mode (1 auto, 2 heat, 3 cool, 4 off).
   */
  async setHeatPumpMode(spaId: number, mode: number): Promise<void> {
    await this.client.put(`/Settings/SetHeatPumpMode/${spaId}`, { mode });
  }

  /**
   * Set the jet pump timeout in minutes.
   */
  async setPumpTimeout(spaId: number, timeout: number): Promise<void> {
    await this.client.put(`/Settings/Timeout/${spaId}`, { timeout });
  }
}
