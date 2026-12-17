import { LandingPage, landingMetadata, landingStaticParams } from '@/components/listings/browse/LandingPage'

export const revalidate = 3600
export const dynamicParams = true

type Params = Promise<{ state: string; city: string; filters?: string[] }>

export async function generateStaticParams() {
  return landingStaticParams('sale')
}

export function generateMetadata({ params }: { params: Params }) {
  return landingMetadata({ kind: 'sale', params })
}

export default function HomesForSalePage({ params }: { params: Params }) {
  return <LandingPage kind="sale" params={params} />
}
