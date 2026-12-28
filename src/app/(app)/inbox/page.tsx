import { whatsappAccess } from '@/lib/sendwia/server-keys'
import { WhatsAppPage } from './whatsapp-page'

export default async function Page() {
  return <WhatsAppPage access={await whatsappAccess()} />
}
