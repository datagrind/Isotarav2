// Data sources: where the addresses, the neighborhood statistics and the other facts come from.
// Static, revalidated hourly, indexable. The address table is built from the `index.json` of the
// current address release (docs/listings/ADDRESS_FILES.md section 6).
import type { Metadata } from 'next'
import { pageMetadata } from '@/components/listings/browse/meta'
import { Breadcrumbs } from '@/components/site/Breadcrumbs'
import { JsonLd } from '@/components/site/JsonLd'
import { Header } from '@/components/ui/ui'
import { getAddressIndex, getDataPointer } from '@/lib/listings/addresses'
import type { AddressIndex } from '@/lib/listings/addresses'
import { breadcrumbJsonLd } from '@/lib/listings/jsonld'
import { dataSourcesPath } from '@/lib/listings/urls'

export const revalidate = 3600

export const metadata: Metadata = pageMetadata({
  title: 'Data sources',
  description: 'Where the addresses, neighborhood statistics and other facts on Isotara come from.',
  path: dataSourcesPath,
})

const LICENSES: Record<string, string> = {
  'LicenseRef-Public-Domain-US': 'US public domain',
  'CC-BY-4.0': 'CC BY 4.0',
  'CC0-1.0': 'CC0 1.0',
  'PDDL-1.0': 'PDDL 1.0',
  'LicenseRef-Public-Domain-US-CA-Law': 'Public domain under California law',
  'LicenseRef-Public-Domain-US-FL-Law': 'Public domain under Florida law',
}

function licenseLabel(tag: string): string {
  return Object.hasOwn(LICENSES, tag) ? LICENSES[tag] : tag
}

/** The address index, or null when the files are not connected or cannot be read right now. */
async function readIndex(): Promise<AddressIndex | null> {
  try {
    return await getAddressIndex()
  } catch {
    return null
  }
}

async function readAcsYear(): Promise<number | null> {
  try {
    const year = Number((await getDataPointer())?.acs)
    return Number.isInteger(year) && year >= 2010 ? year : null
  } catch {
    return null
  }
}

const number = (value: number) => value.toLocaleString('en-US')

export default async function DataSourcesPage() {
  const [index, acsYear] = await Promise.all([readIndex(), readAcsYear()])

  return (
    <div className="ls-container ls-page">
      <JsonLd data={breadcrumbJsonLd([{ name: 'Home', path: '/' }, { name: 'Data sources', path: dataSourcesPath }])} />
      <Breadcrumbs items={[{ label: 'Home', href: '/' }, { label: 'Data sources' }]} />
      <Header title="Data sources" subtitle="Where the facts on Isotara pages come from." />

      <section className="ls-section" aria-labelledby="ls-ds-addresses">
        <h2 id="ls-ds-addresses">Addresses</h2>
        {index ? (
          <>
            <p className="ls-lede">
              Addresses come from the Overture Maps Foundation addresses theme, release {index.release}, which gathers open
              address datasets published by public agencies. Isotara keeps {number(index.addresses)} addresses from the
              datasets below.
            </p>
            <p>
              <a href="https://docs.overturemaps.org/attribution/" rel="noopener">
                Overture Maps attribution
              </a>
            </p>
            <div className="card ls-table-wrap" role="region" aria-labelledby="ls-ds-caption" tabIndex={0}>
              <table className="ls-table">
                <caption id="ls-ds-caption" className="ls-sr-only">
                  Address datasets, with their licences and address counts
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Dataset</th>
                    <th scope="col">Licence</th>
                    <th scope="col">Addresses</th>
                  </tr>
                </thead>
                <tbody>
                  {index.sources.map((source) => (
                    <tr key={source.name}>
                      <th scope="row">{source.name}</th>
                      <td>{licenseLabel(source.license)}</td>
                      <td>{number(source.addresses)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <p className="ls-lede">The address files are not connected on this site yet.</p>
        )}
      </section>

      <section className="ls-section" aria-labelledby="ls-ds-stats">
        <h2 id="ls-ds-stats">Neighborhood statistics</h2>
        <p className="ls-lede">
          U.S. Census Bureau, American Community Survey 5-year estimates,
          {acsYear ? ` ${acsYear - 4}\u2013${acsYear},` : ''} by Census tract.
        </p>
      </section>

      <section className="ls-section" aria-labelledby="ls-ds-flood">
        <h2 id="ls-ds-flood">Flood zones</h2>
        <p className="ls-lede">
          FEMA National Flood Hazard Layer, looked up by the location of the address when a page is built.
        </p>
      </section>

      <section className="ls-section" aria-labelledby="ls-ds-zip">
        <h2 id="ls-ds-zip">ZIP codes, cities and counties</h2>
        <p className="ls-lede">
          U.S. Census Bureau 2020 ZIP Code Tabulation Area relationship files and TIGER/Line tract boundaries.
        </p>
      </section>

      <section className="ls-section" aria-labelledby="ls-ds-listings">
        <h2 id="ls-ds-listings">Listings and owner details</h2>
        <p className="ls-lede">
          Listings, photos and owner details are added by owners and their agents. Isotara does not use MLS data and does
          not copy listings from other sites.
        </p>
      </section>
    </div>
  )
}
