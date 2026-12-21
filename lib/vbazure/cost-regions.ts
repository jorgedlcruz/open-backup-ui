// Open Backup UI v1.6.0
// Approximate map anchors based on Microsoft's regional location list.
// https://learn.microsoft.com/azure/reliability/regions-list
const locations: Record<string, [number, number]> = {
  'Australia Central': [-35.3, 149.1], 'Australia Central 2': [-35.3, 149.1],
  'Australia East': [-33.9, 151.2], 'Australia Southeast': [-37.8, 145],
  'Austria East': [48.2, 16.4], 'Belgium Central': [50.8, 4.4],
  'Brazil South': [-23.5, -46.6], 'Brazil Southeast': [-22.9, -43.2],
  'Canada Central': [43.7, -79.4], 'Canada East': [46.8, -71.2],
  'Central India': [18.5, 73.9], 'Central US': [41.6, -93.6],
  'Chile Central': [-33.4, -70.6], 'Denmark East': [55.7, 12.6],
  'East Asia': [22.3, 114.2], 'East US': [37.5, -79], 'East US 2': [36.7, -78.4],
  'France Central': [48.9, 2.4], 'France South': [43.3, 5.4],
  'Germany North': [52.5, 13.4], 'Germany West Central': [50.1, 8.7],
  'India South Central': [17.4, 78.5], 'Indonesia Central': [-6.2, 106.8],
  'Israel Central': [32, 34.8], 'Italy North': [45.5, 9.2],
  'Japan East': [35.7, 139.7], 'Japan West': [34.7, 135.5],
  'Korea Central': [37.6, 127], 'Korea South': [35.2, 129.1],
  'Malaysia West': [3.1, 101.7], 'Mexico Central': [20.6, -100.4],
  'New Zealand North': [-36.8, 174.8], 'North Central US': [41.9, -87.6],
  'North Europe': [53.3, -6.3], 'Norway East': [59.9, 10.8], 'Norway West': [58.9, 5.7],
  'Poland Central': [52.2, 21], 'Qatar Central': [25.3, 51.5],
  'Saudi Arabia East': [26.4, 50.1], 'South Africa North': [-26.2, 28],
  'South Africa West': [-33.9, 18.4], 'South Central US': [29.4, -98.5],
  'South India': [13.1, 80.3], 'Southeast Asia': [1.3, 103.8], 'Southeast Asia 3': [1.6, 103.6],
  'Spain Central': [40.4, -3.7], 'Sweden Central': [60.7, 17.1], 'Sweden South': [55.6, 13],
  'Switzerland North': [47.4, 8.5], 'Switzerland West': [46.2, 6.1],
  'Taiwan North': [25, 121.6], 'UAE Central': [24.5, 54.4], 'UAE North': [25.2, 55.3],
  'UK South': [51.5, -0.1], 'UK West': [51.5, -3.2], 'West Central US': [41.1, -104.8],
  'West Europe': [52.4, 4.9], 'West India': [19.1, 72.9],
  'West US': [37.8, -122.4], 'West US 2': [47.2, -119.9], 'West US 3': [33.4, -112.1],
}

function key(name: string) {
  return name.replace(/^\([^)]*\)\s*/, '').replace(/[^a-z0-9]/gi, '').toLowerCase()
}

const regions = new Map(Object.keys(locations).map(name => [key(name), name]))

// Cost Management can use the country-first meter label (e.g. "us west 3").
// Keep both the ARM and billing spellings without conflating paired regions.
for (const name of Object.keys(locations)) {
  const parts = name.match(/^(.+) (US|Europe|Asia|India)( \d+)?$/)
  if (parts) regions.set(key(parts[2] + ' ' + parts[1] + (parts[3] ?? '')), name)
}

export function costRegion(name?: string) {
  const region = name?.trim()
  if (!region || /^(unknown|not reported|unavailable|all regions)$/i.test(region)) return 'Unassigned'
  return regions.get(key(region)) ?? region
}

export function regionAnchor(region: string) {
  const point = locations[costRegion(region)]
  if (!Array.isArray(point)) return null
  const [latitude, longitude] = point
  return { x: (longitude + 180) * 2, y: (90 - latitude) * 2 }
}
