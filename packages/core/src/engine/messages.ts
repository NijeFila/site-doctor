import type { OutcomeMessages } from '../i18n/catalog.js';
import type { Locale } from '../report/types.js';

/** Outcomes the runner produces on behalf of any check. */
export const engineMessages: Record<Locale, { outcomes: Record<string, OutcomeMessages> }> = {
  en: {
    outcomes: {
      'check-timeout': {
        summary: 'This check did not finish in time, so there is no result for it.',
        action: 'Run the scan again. If it keeps timing out, the server may be slow to answer.',
      },
      'internal-error': {
        summary: 'This check stopped because of an error in Site Doctor, not on your site.',
        action: 'Run the scan again. If the error repeats, please report it.',
      },
    },
  },
  sr: {
    outcomes: {
      'check-timeout': {
        summary: 'Ova provera se nije završila na vreme, pa za nju nema rezultata.',
        action: 'Pokrenite proveru ponovo. Ako se stalno prekida, server možda sporo odgovara.',
      },
      'internal-error': {
        summary: 'Provera je prekinuta zbog greške u Site Doctor-u, a ne na vašem sajtu.',
        action: 'Pokrenite proveru ponovo. Ako se greška ponovi, prijavite je.',
      },
    },
  },
};
