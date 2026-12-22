import { ServiceUnavailableException } from '@nestjs/common';
import { config } from '../config';
import { CBS_ADAPTER, type CbsAdapter } from './cbs.adapter';
import { HttpCbsAdapter, loadMapping } from './http.adapter';
import { MockCbsAdapter } from './mock.adapter';

/** Placeholder for a bank whose CBS adapter is not written yet: every lookup says so. */
class NotConfiguredAdapter implements CbsAdapter {
  constructor(readonly name: string) {}
  async findCustomer(): Promise<never> {
    throw new ServiceUnavailableException(`The core banking adapter "${this.name}" is not available yet`);
  }
}

export function createCbsAdapter(): CbsAdapter {
  switch (config.cbsAdapter) {
    case 'mock':
      return new MockCbsAdapter();
    case 'http':
      return new HttpCbsAdapter({ ...config.cbs, auth: config.cbs.auth, caFile: config.cbs.caFile || undefined, mapping: loadMapping(config.cbs.mappingFile) });
    default:
      return new NotConfiguredAdapter(config.cbsAdapter);
  }
}

export const cbsProvider = { provide: CBS_ADAPTER, useFactory: createCbsAdapter };
