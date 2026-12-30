import type { CampaignSummary } from './models/campaign.model';

export const statusLabel: Record<CampaignSummary['status'], string> = {
  ACTIVE: 'En curso',
  SUCCESSION_PENDING: 'Sucesión pendiente',
  ENDED: 'Finalizada',
};

const calendar = new Intl.DateTimeFormat('es-ES', { dateStyle: 'medium', timeStyle: 'short' });

export function creationDate(iso: string): string {
  return calendar.format(new Date(iso));
}

export function reference(id: string): string {
  return id.slice(-8).toUpperCase();
}
