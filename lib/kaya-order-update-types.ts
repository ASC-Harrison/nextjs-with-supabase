export const KAYA_UPDATE_TYPES = {
 BACKORDERED:"Backordered",
 PARTIAL_SHIPMENT:"Partial shipment",
 SHIPPING:"Shipping",
 NOT_BACKORDERED:"Not backordered / backorder cleared",
 OTHER:"Other vendor or issue update",
} as const;
export type KayaUpdateStatus = keyof typeof KAYA_UPDATE_TYPES;
export function isKayaUpdateStatus(value:unknown):value is KayaUpdateStatus {
 return typeof value==="string" && Object.prototype.hasOwnProperty.call(KAYA_UPDATE_TYPES,value);
}
