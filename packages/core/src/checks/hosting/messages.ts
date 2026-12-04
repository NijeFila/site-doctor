import {
  str,
  type MessageBundle,
  type OutcomeMessages,
  type TranslationOf,
} from '../../i18n/catalog.js';

type Outcomes = Record<
  'match' | 'partial' | 'unexpected' | 'none-observed' | 'no-expectation' | 'not-measured',
  OutcomeMessages
>;

function outcomesEn(thing: string, subject: string): Outcomes {
  return {
    match: {
      summary: (p) =>
        `The ${thing} of ${str(p, subject)} match the hosting account: ${str(p, 'observed')}.`,
    },
    partial: {
      summary: (p) =>
        `The ${thing} point to the hosting account, but some expected ones are missing: ${str(p, 'missing')}.`,
      action: 'Add the missing records if they are part of your hosting setup.',
    },
    unexpected: {
      summary: (p) =>
        `The ${thing} of ${str(p, subject)} include ${str(p, 'unexpected')}, which the hosting account does not expect. Traffic may be going somewhere else.`,
      action: (p) =>
        `Point the ${thing} to ${str(p, 'expected')}, unless the change is intentional.`,
    },
    'none-observed': {
      summary: (p) =>
        `No ${thing} were found for ${str(p, subject)}; the hosting account expects ${str(p, 'expected')}.`,
      action: (p) => `Set the ${thing} to ${str(p, 'expected')}.`,
    },
    'no-expectation': {
      summary: 'No expected values were supplied, so there is nothing to compare.',
    },
    'not-measured': { summary: 'The records could not be looked up this time.' },
  };
}

function outcomesSr(thing: string, subject: string): Outcomes {
  return {
    match: {
      summary: (p) =>
        `${thing} za ${str(p, subject)} odgovaraju hosting nalogu: ${str(p, 'observed')}.`,
    },
    partial: {
      summary: (p) =>
        `${thing} pokazuju na hosting nalog, ali neki očekivani nedostaju: ${str(p, 'missing')}.`,
      action: 'Dodajte zapise koji nedostaju ako su deo vašeg hosting podešavanja.',
    },
    unexpected: {
      summary: (p) =>
        `${thing} za ${str(p, subject)} uključuju ${str(p, 'unexpected')}, što hosting nalog ne očekuje. Saobraćaj možda ide na drugo mesto.`,
      action: (p) => `Usmerite ih na ${str(p, 'expected')}, osim ako je promena namerna.`,
    },
    'none-observed': {
      summary: (p) =>
        `Za ${str(p, subject)} nisu pronađeni zapisi; hosting nalog očekuje ${str(p, 'expected')}.`,
      action: (p) => `Podesite ih na ${str(p, 'expected')}.`,
    },
    'no-expectation': { summary: 'Očekivane vrednosti nisu zadate, pa nema šta da se poredi.' },
    'not-measured': { summary: 'Zapisi ovaj put nisu mogli da se provere.' },
  };
}

export const en = {
  checks: {
    'hosting.addresses': {
      title: 'Website points to the hosting account',
      outcomes: outcomesEn('addresses', 'hostname'),
    },
    'hosting.nameservers': {
      title: 'Domain uses the expected nameservers',
      outcomes: outcomesEn('nameservers', 'zone'),
    },
    'hosting.mail': {
      title: 'Mail goes to the expected servers',
      outcomes: outcomesEn('mail servers', 'domain'),
    },
  },
  labels: { expected: 'Expected', observed: 'Found in DNS' },
} satisfies MessageBundle;

export const sr: TranslationOf<typeof en> = {
  checks: {
    'hosting.addresses': {
      title: 'Sajt pokazuje na hosting nalog',
      outcomes: outcomesSr('Adrese', 'hostname'),
    },
    'hosting.nameservers': {
      title: 'Domen koristi očekivane nameservere',
      outcomes: outcomesSr('Nameserveri', 'zone'),
    },
    'hosting.mail': {
      title: 'Pošta ide na očekivane servere',
      outcomes: outcomesSr('Mail serveri', 'domain'),
    },
  },
  labels: { expected: 'Očekivano', observed: 'Pronađeno u DNS-u' },
};
