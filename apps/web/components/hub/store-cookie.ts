/** The dashboard's store filter, remembered on this computer per business. */
export const storeCookie = (tenantId: string) => `pos_dash_store_${tenantId.replace(/[^a-f0-9]/gi, '')}`;
