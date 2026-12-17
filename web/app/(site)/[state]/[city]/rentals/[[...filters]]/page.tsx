import { LandingPage, landingMetadata, landingStaticParams } from '@/components/listings/browse/LandingPage'

export const revalidate = 3600
export const dynamicParams = true

type Params = Promise<{ state: string; city: string; filters?: string[] }>

export async function generateStaticParams() {
  return landingStaticParams('rent')
}

export function generateMetadata({ params }: { params: Params }) {
  return landingMetadata({ kind: 'rent', params })
}

export default function RentalsPage({ params }: { params: Params }) {
  return <LandingPage kind="rent" params={params} />
}
