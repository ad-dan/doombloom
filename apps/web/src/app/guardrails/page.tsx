import type { Metadata } from 'next';
import { GuardrailsView } from '@/components/GuardrailsView';
import { buildPageMetadata } from '@/lib/seo';

export const metadata: Metadata = buildPageMetadata({
  title: 'Bloxchain Guardrails',
  description:
    'Inspect Shared Bloxchain Account policies, GuardController target/selector whitelists, and live Allowed vs. Rejected proofs on Sepolia.',
  path: '/guardrails',
});

export default function GuardrailsPage() {
  return <GuardrailsView />;
}
