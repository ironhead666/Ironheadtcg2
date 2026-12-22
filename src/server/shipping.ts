import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { systemSettings } from '../db/schema.ts';

export type SupportedCourier = 'jne' | 'jnt';

export interface WarehouseConfig {
  label: string;
  streetAddress: string;
  district: string;
  city: string;
  province: string;
  postalCode: string;
  originAreaId: string;
  contactName: string;
  contactPhone: string;
  couriers: string;
}

export interface ShippingDestination {
  id: string;
  label: string;
  subdistrict: string;
  district: string;
  city: string;
  province: string;
  zipCode: string;
  provider: 'biteship' | 'rajaongkir';
}

export interface ShippingRateOption {
  courier: SupportedCourier;
  courierName: 'JNE' | 'J&T Express';
  service: string;
  description: string;
  costIdr: number;
  etd: string;
  billableKg: number;
  source: 'live' | 'estimated';
  providerName: 'biteship' | 'rajaongkir' | 'estimate';
  officialUrl: string;
}

export interface ShippingQuoteResult {
  live: boolean;
  provider: 'biteship' | 'rajaongkir' | 'estimated';
  source: 'live' | 'estimated';
  originLabel: string;
  originConfigured: boolean;
  destinationLabel: string;
  weightGrams: number;
  billableKg: number;
  notice: string;
  officialLinks: {
    jne: string;
    jnt: string;
  };
  rates: ShippingRateOption[];
}

export const STORE_ORIGIN_LABEL = 'Mojosari, Kabupaten Mojokerto, Jawa Timur';
export const OFFICIAL_COURIER_URLS = {
  jne: 'https://www.jne.co.id',
  jnt: 'https://www.jet.co.id',
} as const;

const DEFAULT_BITESHIP_BASE_URL = 'https://api.biteship.com';
const RAJAONGKIR_BASE_URL = 'https://rajaongkir.komerce.id/api/v1';

export const DEFAULT_WAREHOUSE_CONFIG: WarehouseConfig = {
  label: STORE_ORIGIN_LABEL,
  streetAddress: '',
  district: 'Mojosari',
  city: 'Kabupaten Mojokerto',
  province: 'Jawa Timur',
  postalCode: '',
  originAreaId: '',
  contactName: 'IRONHEAD TCG STORE',
  contactPhone: '081338833736',
  couriers: 'jne,jnt',
};

let cachedRajaOriginId: string | null = null;

function getBiteshipKey(): string {
  return (process.env['BITESHIP_API_KEY'] ?? '').trim();
}

function getSafeBiteshipBaseUrl(): string {
  const raw = (process.env['BITESHIP_BASE_URL'] ?? DEFAULT_BITESHIP_BASE_URL).trim();
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' && parsed.hostname === 'api.biteship.com') {
      return parsed.origin;
    }
  } catch {
    // Fallback to official Biteship host
  }
  return DEFAULT_BITESHIP_BASE_URL;
}

function getRajaOngkirKey(): string {
  return (process.env['RAJAONGKIR_API_KEY'] ?? '').trim();
}

export function getActiveShippingProvider(): 'biteship' | 'rajaongkir' | 'none' {
  if (getBiteshipKey()) return 'biteship';
  if (getRajaOngkirKey()) return 'rajaongkir';
  return 'none';
}

export function isLiveShippingConfigured(): boolean {
  return getActiveShippingProvider() !== 'none';
}

export async function getWarehouseConfig(): Promise<WarehouseConfig> {
  try {
    const [row] = await db
      .select()
      .from(systemSettings)
      .where(eq(systemSettings.key, 'warehouse_config'))
      .limit(1);
    const val = (row?.value ?? {}) as Partial<WarehouseConfig>;
    return {
      label: typeof val.label === 'string' && val.label.trim() ? val.label.trim() : STORE_ORIGIN_LABEL,
      streetAddress: typeof val.streetAddress === 'string' ? val.streetAddress.trim() : '',
      district: typeof val.district === 'string' && val.district.trim() ? val.district.trim() : 'Mojosari',
      city: typeof val.city === 'string' && val.city.trim() ? val.city.trim() : 'Kabupaten Mojokerto',
      province: typeof val.province === 'string' && val.province.trim() ? val.province.trim() : 'Jawa Timur',
      postalCode: typeof val.postalCode === 'string' ? val.postalCode.trim() : '',
      originAreaId:
        typeof val.originAreaId === 'string' && val.originAreaId.trim()
          ? val.originAreaId.trim()
          : (process.env['BITESHIP_ORIGIN_AREA_ID'] ?? '').trim(),
      contactName:
        typeof val.contactName === 'string' && val.contactName.trim()
          ? val.contactName.trim()
          : 'IRONHEAD TCG STORE',
      contactPhone:
        typeof val.contactPhone === 'string' && val.contactPhone.trim()
          ? val.contactPhone.trim()
          : '081338833736',
      couriers:
        typeof val.couriers === 'string' && val.couriers.trim()
          ? val.couriers.trim()
          : 'jne,jnt',
    };
  } catch {
    return {
      ...DEFAULT_WAREHOUSE_CONFIG,
      originAreaId: (process.env['BITESHIP_ORIGIN_AREA_ID'] ?? '').trim(),
    };
  }
}

function normalizeCourierName(code: string): 'JNE' | 'J&T Express' {
  return code.toLowerCase().includes('jnt') || code.toLowerCase().includes('j&t')
    ? 'J&T Express'
    : 'JNE';
}

function normalizeCourierCode(code: string): SupportedCourier {
  return code.toLowerCase().includes('jnt') || code.toLowerCase().includes('j&t')
    ? 'jnt'
    : 'jne';
}

export async function searchShippingDestinations(search: string): Promise<{
  live: boolean;
  provider: 'biteship' | 'rajaongkir' | 'none';
  destinations: ShippingDestination[];
  message?: string;
}> {
  const trimmed = search.trim();
  const biteshipKey = getBiteshipKey();

  if (biteshipKey) {
    if (trimmed.length < 3) {
      return { live: true, provider: 'biteship', destinations: [] };
    }
    const baseUrl = getSafeBiteshipBaseUrl();
    const url = new URL(`${baseUrl}/v1/maps/areas`);
    url.searchParams.set('countries', 'ID');
    url.searchParams.set('input', trimmed);
    url.searchParams.set('type', 'single');

    const resp = await fetch(url.toString(), {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${biteshipKey}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(8000),
    });

    if (!resp.ok) {
      throw new Error(`Biteship area search failed (${resp.status}).`);
    }

    const json = (await resp.json()) as {
      areas?: Array<{
        id?: string;
        name?: string;
        administrative_division_level_1_name?: string;
        administrative_division_level_2_name?: string;
        administrative_division_level_3_name?: string;
        postal_code?: string | number;
      }>;
    };

    const destinations: ShippingDestination[] = (json.areas ?? [])
      .filter((a) => Boolean(a.id))
      .map((a) => ({
        id: String(a.id),
        label: a.name || [a.administrative_division_level_3_name, a.administrative_division_level_2_name, a.administrative_division_level_1_name].filter(Boolean).join(', '),
        subdistrict: '',
        district: a.administrative_division_level_3_name ?? '',
        city: a.administrative_division_level_2_name ?? '',
        province: a.administrative_division_level_1_name ?? '',
        zipCode: a.postal_code !== undefined && a.postal_code !== null ? String(a.postal_code) : '',
        provider: 'biteship',
      }));

    return { live: true, provider: 'biteship', destinations };
  }

  const rajaKey = getRajaOngkirKey();
  if (rajaKey) {
    if (trimmed.length < 3) {
      return { live: true, provider: 'rajaongkir', destinations: [] };
    }
    const url = new URL(`${RAJAONGKIR_BASE_URL}/destination/domestic-destination`);
    url.searchParams.set('search', trimmed);
    url.searchParams.set('limit', '12');

    const resp = await fetch(url.toString(), {
      method: 'GET',
      headers: { key: rajaKey, Accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });

    if (!resp.ok) {
      throw new Error(`Shipping destination lookup failed (${resp.status}).`);
    }

    const json = (await resp.json()) as {
      data?: Array<{
        id?: string | number;
        label?: string;
        subdistrict_name?: string;
        district_name?: string;
        city_name?: string;
        province_name?: string;
        zip_code?: string;
      }>;
    };

    const destinations: ShippingDestination[] = (json.data ?? [])
      .filter((d) => d.id !== undefined && d.id !== null)
      .map((d) => ({
        id: String(d.id),
        label: d.label || [d.subdistrict_name, d.district_name, d.city_name, d.province_name].filter(Boolean).join(', '),
        subdistrict: d.subdistrict_name ?? '',
        district: d.district_name ?? '',
        city: d.city_name ?? '',
        province: d.province_name ?? '',
        zipCode: d.zip_code ?? '',
        provider: 'rajaongkir',
      }));

    return { live: true, provider: 'rajaongkir', destinations };
  }

  return {
    live: false,
    provider: 'none',
    destinations: [],
    message: 'Biteship API key is not configured yet. Using zone-based estimation from Mojosari, Mojokerto.',
  };
}

async function resolveRajaOriginId(apiKey: string): Promise<string | null> {
  const explicit = (process.env['RAJAONGKIR_ORIGIN_ID'] ?? '').trim();
  if (explicit) return explicit;
  if (cachedRajaOriginId) return cachedRajaOriginId;

  const url = new URL(`${RAJAONGKIR_BASE_URL}/destination/domestic-destination`);
  url.searchParams.set('search', 'mojosari mojokerto');
  url.searchParams.set('limit', '5');

  const resp = await fetch(url.toString(), {
    method: 'GET',
    headers: { key: apiKey, Accept: 'application/json' },
    signal: AbortSignal.timeout(8000),
  });
  if (!resp.ok) return null;

  const json = (await resp.json()) as {
    data?: Array<{ id?: string | number; city_name?: string; district_name?: string }>;
  };
  const match =
    (json.data ?? []).find((d) => (d.district_name ?? '').toLowerCase().includes('mojosari')) ??
    (json.data ?? []).find((d) => (d.city_name ?? '').toLowerCase().includes('mojokerto')) ??
    (json.data ?? [])[0];
  if (match?.id !== undefined && match.id !== null) {
    cachedRajaOriginId = String(match.id);
    return cachedRajaOriginId;
  }
  return null;
}

type ZoneTier = 'LOCAL_EAST_JAVA' | 'JAVA_BALI' | 'OUTER_ISLAND_WEST' | 'EAST_INDONESIA';

function classifyZoneFromMojokerto(city = '', province = ''): ZoneTier {
  const c = city.toLowerCase();
  const p = province.toLowerCase();
  const combined = `${c} ${p}`;

  if (
    c.includes('mojokerto') ||
    c.includes('mojosari') ||
    p.includes('jawa timur') ||
    p.includes('east java') ||
    c.includes('surabaya') ||
    c.includes('sidoarjo') ||
    c.includes('jombang') ||
    c.includes('gresik') ||
    c.includes('malang') ||
    c.includes('kediri') ||
    c.includes('pasuruan') ||
    c.includes('lamongan')
  ) {
    return 'LOCAL_EAST_JAVA';
  }
  if (
    combined.includes('jakarta') ||
    combined.includes('jabodetabek') ||
    combined.includes('jawa barat') ||
    combined.includes('west java') ||
    combined.includes('jawa tengah') ||
    combined.includes('central java') ||
    combined.includes('yogyakarta') ||
    combined.includes('banten') ||
    combined.includes('bandung') ||
    combined.includes('semarang') ||
    combined.includes('bekasi') ||
    combined.includes('depok') ||
    combined.includes('tangerang') ||
    combined.includes('bogor') ||
    combined.includes('solo') ||
    combined.includes('surakarta') ||
    combined.includes('bali') ||
    combined.includes('denpasar')
  ) {
    return 'JAVA_BALI';
  }
  if (
    combined.includes('papua') ||
    combined.includes('maluku') ||
    combined.includes('ambon') ||
    combined.includes('ternate') ||
    combined.includes('jayapura') ||
    combined.includes('sorong') ||
    combined.includes('kupang') ||
    combined.includes('ntt')
  ) {
    return 'EAST_INDONESIA';
  }
  return 'OUTER_ISLAND_WEST';
}

function buildEstimatedRates(params: {
  originLabel: string;
  originConfigured: boolean;
  city?: string;
  province?: string;
  weightGrams: number;
  couriers: SupportedCourier[];
  reason?: string;
}): ShippingQuoteResult {
  const billableKg = Math.max(1, Math.ceil((params.weightGrams || 200) / 1000));
  const zone = classifyZoneFromMojokerto(params.city, params.province);

  const perKgTable: Record<
    ZoneTier,
    {
      jntEz: [number, string];
      jntSuper: [number, string];
      jneOke: [number, string];
      jneReg: [number, string];
      jneYes: [number, string];
    }
  > = {
    LOCAL_EAST_JAVA: {
      jntEz: [10000, '1-2'],
      jntSuper: [19000, '1'],
      jneOke: [9000, '2-3'],
      jneReg: [11000, '1-2'],
      jneYes: [20000, '1'],
    },
    JAVA_BALI: {
      jntEz: [18000, '2-3'],
      jntSuper: [32000, '1-2'],
      jneOke: [16000, '3-5'],
      jneReg: [19000, '2-3'],
      jneYes: [33000, '1-2'],
    },
    OUTER_ISLAND_WEST: {
      jntEz: [36000, '3-6'],
      jntSuper: [58000, '2-3'],
      jneOke: [32000, '4-7'],
      jneReg: [38000, '3-5'],
      jneYes: [62000, '1-2'],
    },
    EAST_INDONESIA: {
      jntEz: [68000, '5-9'],
      jntSuper: [98000, '3-5'],
      jneOke: [62000, '6-10'],
      jneReg: [72000, '4-7'],
      jneYes: [105000, '2-4'],
    },
  };

  const t = perKgTable[zone];
  const allRates: ShippingRateOption[] = [
    {
      courier: 'jnt',
      courierName: 'J&T Express',
      service: 'EZ',
      description: 'J&T Express Reguler (EZ)',
      costIdr: t.jntEz[0] * billableKg,
      etd: t.jntEz[1],
      billableKg,
      source: 'estimated',
      providerName: 'estimate',
      officialUrl: OFFICIAL_COURIER_URLS.jnt,
    },
    {
      courier: 'jnt',
      courierName: 'J&T Express',
      service: 'SUPER',
      description: 'J&T Express Prioritas (SUPER)',
      costIdr: t.jntSuper[0] * billableKg,
      etd: t.jntSuper[1],
      billableKg,
      source: 'estimated',
      providerName: 'estimate',
      officialUrl: OFFICIAL_COURIER_URLS.jnt,
    },
    {
      courier: 'jne',
      courierName: 'JNE',
      service: 'OKE',
      description: 'JNE Ongkos Kirim Ekonomis',
      costIdr: t.jneOke[0] * billableKg,
      etd: t.jneOke[1],
      billableKg,
      source: 'estimated',
      providerName: 'estimate',
      officialUrl: OFFICIAL_COURIER_URLS.jne,
    },
    {
      courier: 'jne',
      courierName: 'JNE',
      service: 'REG',
      description: 'JNE Layanan Reguler',
      costIdr: t.jneReg[0] * billableKg,
      etd: t.jneReg[1],
      billableKg,
      source: 'estimated',
      providerName: 'estimate',
      officialUrl: OFFICIAL_COURIER_URLS.jne,
    },
    {
      courier: 'jne',
      courierName: 'JNE',
      service: 'YES',
      description: 'JNE Yakin Esok Sampai',
      costIdr: t.jneYes[0] * billableKg,
      etd: t.jneYes[1],
      billableKg,
      source: 'estimated',
      providerName: 'estimate',
      officialUrl: OFFICIAL_COURIER_URLS.jne,
    },
  ];

  const allowed = new Set(params.couriers);
  const destinationLabel = [params.city, params.province].filter(Boolean).join(', ') || 'Tujuan Indonesia';

  return {
    live: false,
    provider: 'estimated',
    source: 'estimated',
    originLabel: params.originLabel,
    originConfigured: params.originConfigured,
    destinationLabel,
    weightGrams: Math.max(100, Math.round(params.weightGrams || 200)),
    billableKg,
    notice:
      params.reason ||
      'Estimasi zona dari Mojosari, Mojokerto ditampilkan. Atur BITESHIP_API_KEY di Secrets dan alamat/Origin Area ID gudang di Admin Settings untuk ongkir live Biteship.',
    officialLinks: OFFICIAL_COURIER_URLS,
    rates: allRates.filter((r) => allowed.has(r.courier)),
  };
}

export async function calculateJneJntRates(params: {
  destinationId?: string;
  destinationPostalCode?: string;
  destinationCity?: string;
  destinationProvince?: string;
  weightGrams: number;
  itemValueIdr?: number;
  couriers?: SupportedCourier[];
}): Promise<ShippingQuoteResult> {
  const couriers: SupportedCourier[] =
    params.couriers && params.couriers.length > 0 ? params.couriers : ['jnt', 'jne'];
  const weightGrams = Math.max(100, Math.min(50000, Math.round(params.weightGrams || 200)));
  const billableKg = Math.max(1, Math.ceil(weightGrams / 1000));
  const warehouse = await getWarehouseConfig();
  const originLabel = warehouse.label || STORE_ORIGIN_LABEL;
  const originConfigured = Boolean(warehouse.originAreaId || /^\d{5}$/.test(warehouse.postalCode));

  // 1. Primary: Biteship API v1
  const biteshipKey = getBiteshipKey();
  if (biteshipKey) {
    if (!originConfigured) {
      return buildEstimatedRates({
        originLabel,
        originConfigured: false,
        city: params.destinationCity,
        province: params.destinationProvince,
        weightGrams,
        couriers,
        reason:
          'BITESHIP_API_KEY sudah aktif, tetapi Biteship Origin Area ID / kode pos gudang Mojosari belum diatur di Admin → Banks & Config.',
      });
    }

    const rawDestId = (params.destinationId ?? '').trim();
    const safeDestAreaId = /^[A-Za-z0-9\-_]{6,80}$/.test(rawDestId) ? rawDestId : '';
    const safeDestPostal = /^\d{5}$/.test((params.destinationPostalCode ?? '').trim())
      ? Number((params.destinationPostalCode ?? '').trim())
      : undefined;

    let finalDestAreaId = safeDestAreaId;
    let destinationLabel = [params.destinationCity, params.destinationProvince].filter(Boolean).join(', ');

    if (!finalDestAreaId && !safeDestPostal && params.destinationCity) {
      try {
        const found = await searchShippingDestinations(params.destinationCity);
        if (found.destinations[0]) {
          finalDestAreaId = found.destinations[0].id;
          destinationLabel = found.destinations[0].label;
        }
      } catch {
        // Fallback cleanly below
      }
    }

    if (finalDestAreaId || safeDestPostal) {
      try {
        const baseUrl = getSafeBiteshipBaseUrl();
        const body: Record<string, unknown> = {
          couriers: couriers.join(','),
          items: [
            {
              name: 'Pokémon TCG Order',
              description: 'Collectible trading cards and sealed products',
              value: Math.max(10000, Math.round(params.itemValueIdr || 100000)),
              weight: weightGrams,
              quantity: 1,
            },
          ],
        };
        if (warehouse.originAreaId) {
          body['origin_area_id'] = warehouse.originAreaId;
        } else if (/^\d{5}$/.test(warehouse.postalCode)) {
          body['origin_postal_code'] = Number(warehouse.postalCode);
        }
        if (finalDestAreaId) {
          body['destination_area_id'] = finalDestAreaId;
        } else if (safeDestPostal) {
          body['destination_postal_code'] = safeDestPostal;
        }

        const resp = await fetch(`${baseUrl}/v1/rates/couriers`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${biteshipKey}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(10000),
        });

        if (!resp.ok) {
          throw new Error(`Biteship HTTP ${resp.status}`);
        }

        const json = (await resp.json()) as {
          pricing?: Array<{
            company?: string;
            courier_name?: string;
            name?: string;
            courier_code?: string;
            code?: string;
            type?: string;
            courier_service_code?: string;
            service_type?: string;
            description?: string;
            shipment_duration_range?: string;
            shipment_duration_unit?: string;
            duration?: string;
            price?: number;
          }>;
        };

        const rates: ShippingRateOption[] = (json.pricing ?? [])
          .filter((p) => typeof p.price === 'number' && p.price > 0)
          .map((p) => {
            const rawCode = p.courier_code || p.company || p.code || p.name || '';
            const code = normalizeCourierCode(rawCode);
            const courierName = normalizeCourierName(rawCode);
            const svc = (p.courier_service_code || p.service_type || p.type || 'REG').toUpperCase();
            const etd =
              p.shipment_duration_range ||
              String(p.duration || '').replace(/\s*day(s)?/i, '').trim() ||
              '2-4';
            return {
              courier: code,
              courierName,
              service: svc,
              description: p.description || `${courierName} ${svc}`,
              costIdr: Math.round(p.price!),
              etd,
              billableKg,
              source: 'live' as const,
              providerName: 'biteship' as const,
              officialUrl: OFFICIAL_COURIER_URLS[code],
            };
          })
          .sort((a, b) => a.costIdr - b.costIdr);

        if (rates.length > 0) {
          return {
            live: true,
            provider: 'biteship',
            source: 'live',
            originLabel,
            originConfigured: true,
            destinationLabel: destinationLabel || 'Tujuan Terpilih',
            weightGrams,
            billableKg,
            notice: 'Tarif live dari Biteship API untuk pengiriman dari gudang Mojosari, Kabupaten Mojokerto.',
            officialLinks: OFFICIAL_COURIER_URLS,
            rates,
          };
        }
      } catch (err) {
        console.error('Biteship rate check error:', err);
      }
    }
  }

  // 2. Optional legacy fallback: RajaOngkir (Komerce v2)
  const rajaKey = getRajaOngkirKey();
  if (rajaKey) {
    let resolvedDestinationId = /^\d{1,12}$/.test((params.destinationId ?? '').trim())
      ? (params.destinationId ?? '').trim()
      : '';
    let destinationLabel = [params.destinationCity, params.destinationProvince].filter(Boolean).join(', ');

    if (!resolvedDestinationId && params.destinationCity) {
      try {
        const found = await searchShippingDestinations(params.destinationCity);
        if (found.destinations[0]) {
          resolvedDestinationId = found.destinations[0].id;
          destinationLabel = found.destinations[0].label;
        }
      } catch {
        // Fallback below
      }
    }

    const originId = await resolveRajaOriginId(rajaKey);
    if (originId && resolvedDestinationId) {
      try {
        const resp = await fetch(`${RAJAONGKIR_BASE_URL}/calculate/domestic-cost`, {
          method: 'POST',
          headers: {
            key: rajaKey,
            'Content-Type': 'application/x-www-form-urlencoded',
            Accept: 'application/json',
          },
          body: new URLSearchParams({
            origin: originId,
            destination: resolvedDestinationId,
            weight: String(weightGrams),
            courier: couriers.join(':'),
          }),
          signal: AbortSignal.timeout(9000),
        });

        if (resp.ok) {
          const json = (await resp.json()) as {
            data?: Array<{
              name?: string;
              code?: string;
              service?: string;
              description?: string;
              cost?: number;
              etd?: string;
            }>;
          };

          const rates: ShippingRateOption[] = (json.data ?? [])
            .filter((r) => typeof r.cost === 'number' && r.cost > 0 && r.service)
            .map((r) => {
              const code = normalizeCourierCode(r.code || r.name || '');
              const courierName = normalizeCourierName(r.code || r.name || '');
              return {
                courier: code,
                courierName,
                service: String(r.service).toUpperCase(),
                description: r.description || `${courierName} ${r.service}`,
                costIdr: Math.round(r.cost!),
                etd: String(r.etd || '').replace(/\s*day(s)?/i, '').trim() || '2-4',
                billableKg,
                source: 'live' as const,
                providerName: 'rajaongkir' as const,
                officialUrl: OFFICIAL_COURIER_URLS[code],
              };
            })
            .sort((a, b) => a.costIdr - b.costIdr);

          if (rates.length > 0) {
            return {
              live: true,
              provider: 'rajaongkir',
              source: 'live',
              originLabel,
              originConfigured: true,
              destinationLabel: destinationLabel || 'Tujuan Terpilih',
              weightGrams,
              billableKg,
              notice: 'Tarif live langsung dari API RajaOngkir untuk JNE & J&T Express.',
              officialLinks: OFFICIAL_COURIER_URLS,
              rates,
            };
          }
        }
      } catch (err) {
        console.error('RajaOngkir rate check error:', err);
      }
    }
  }

  return buildEstimatedRates({
    originLabel,
    originConfigured,
    city: params.destinationCity,
    province: params.destinationProvince,
    weightGrams,
    couriers,
  });
}
