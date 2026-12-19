import { Injectable } from "@nestjs/common";
import { Env } from "./env.schema";

@Injectable()
export class AppConfigService {
  constructor(private readonly env: Env) {}

  get nodeEnv(): Env["NODE_ENV"] {
    return this.env.NODE_ENV;
  }

  get isProduction(): boolean {
    return this.env.NODE_ENV === "production";
  }

  get isDevelopment(): boolean {
    return this.env.NODE_ENV === "development";
  }

  get isTest(): boolean {
    return this.env.NODE_ENV === "test";
  }

  get apiPort(): number {
    return this.env.API_PORT;
  }

  get appUrl(): string {
    return this.env.APP_URL.replace(/\/$/, "");
  }

  get databaseUrl(): string {
    return this.env.DATABASE_URL;
  }

  get redisUrl(): string {
    return this.env.REDIS_URL;
  }

  get corsOrigins(): string[] {
    return this.env.CORS_ORIGIN.split(",")
      .map((origin) => origin.trim())
      .filter(Boolean);
  }

  /** Origins allowed by OriginGuard (APP_URL + CORS_ORIGIN list). */
  get allowedOrigins(): string[] {
    return Array.from(new Set([this.appUrl, ...this.corsOrigins]));
  }

  get jwtAccessSecret(): string {
    return this.env.JWT_ACCESS_SECRET;
  }

  get accessTokenTtlSeconds(): number {
    return this.env.ACCESS_TOKEN_TTL_SECONDS;
  }

  /** Kept so existing env files stay valid. Sessions are not ended from this value. */
  get refreshTokenTtlDays(): number {
    return this.env.REFRESH_TOKEN_TTL_DAYS;
  }

  /** Exact reverse-proxy hop count for Fastify trustProxy (never `true`). */
  get trustProxyHops(): number {
    return this.env.TRUST_PROXY_HOPS;
  }

  get s3Endpoint(): string {
    return this.env.S3_ENDPOINT;
  }

  get s3Region(): string {
    return this.env.S3_REGION;
  }

  get s3AccessKey(): string {
    return this.env.S3_ACCESS_KEY;
  }

  get s3SecretKey(): string {
    return this.env.S3_SECRET_KEY;
  }

  get s3Bucket(): string {
    return this.env.S3_BUCKET;
  }

  get gotenbergUrl(): string {
    return this.env.GOTENBERG_URL;
  }

  get smtpHost(): string {
    return this.env.SMTP_HOST;
  }

  get smtpPort(): number {
    return this.env.SMTP_PORT;
  }

  get smtpFrom(): string {
    return this.env.SMTP_FROM;
  }

  get smtpSecure(): boolean {
    return this.env.SMTP_SECURE;
  }

  get smtpUser(): string | undefined {
    return this.env.SMTP_USER;
  }

  get smtpPassword(): string | undefined {
    return this.env.SMTP_PASSWORD;
  }

  get bullmqPrefix(): string {
    return this.env.BULLMQ_PREFIX;
  }

  get myposConfigPack(): string | undefined {
    return this.env.MYPOS_CONFIG_PACK;
  }

  get myposCheckoutUrl(): string | undefined {
    return this.env.MYPOS_CHECKOUT_URL;
  }

  /** Public webhook URL sent to myPOS as URL_Notify. */
  get myposNotifyUrl(): string {
    return this.env.MYPOS_NOTIFY_URL ?? `${this.appUrl}/api/mypos/webhook`;
  }

  get eposPartnerId(): string | undefined {
    return this.env.MYPOS_EPOS_PARTNER_ID;
  }

  get eposApplicationId(): string | undefined {
    return this.env.MYPOS_EPOS_APPLICATION_ID;
  }

  get eposClientId(): string | undefined {
    return this.env.MYPOS_EPOS_CLIENT_ID;
  }

  get eposClientSecret(): string | undefined {
    return this.env.MYPOS_EPOS_CLIENT_SECRET;
  }

  get eposMerchantClientId(): string | undefined {
    return this.env.MYPOS_EPOS_MERCHANT_CLIENT_ID;
  }

  get eposMerchantClientSecret(): string | undefined {
    return this.env.MYPOS_EPOS_MERCHANT_CLIENT_SECRET;
  }

  get eposWebhookSecret(): string | undefined {
    return this.env.MYPOS_EPOS_WEBHOOK_SECRET;
  }

  /** Production gateway unless MYPOS_EPOS_GATEWAY_URL overrides it (demo gateway in tests). */
  get eposGatewayUrl(): string {
    return this.env.MYPOS_EPOS_GATEWAY_URL ?? "https://api-gateway.mypos.com";
  }

  /**
   * True when every credential the ePOS client needs is set. Terminal ids are
   * not part of this: they live in `mypos_terminals`.
   */
  get eposConfigured(): boolean {
    return Boolean(
      this.eposPartnerId &&
        this.eposApplicationId &&
        this.eposClientId &&
        this.eposClientSecret &&
        this.eposMerchantClientId &&
        this.eposMerchantClientSecret &&
        this.eposWebhookSecret,
    );
  }
}
