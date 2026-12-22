// The local addresses opened lately, the last one first. No host call here.

const ADDRESSES_KEPT = 8;

export const withAddress = (addresses, url) => [url, ...addresses.filter((one) => one !== url)].slice(0, ADDRESSES_KEPT);
