export const LOOKUP_KEY: string;
export const PRODUCT_NAME: string;
export function setup(key: string | undefined, fetchImpl?: typeof fetch): Promise<string>;
