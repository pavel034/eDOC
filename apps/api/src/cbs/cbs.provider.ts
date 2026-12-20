import { ServiceUnavailableException } from '@nestjs/common';
import { config } from '../config';
import { CBS_ADAPTER, type CbsAdapter } from './cbs.adapter';
import { MockCbsAdapter } from './mock.adapter';

/** Placeholder for a bank whose CBS adapter is not written yet: every lookup says so. */
class NotConfiguredAdapter implements CbsAdapter {
  constructor(readonly name: string) {}
  async findCustomer(): Promise<never> {
    throw new ServiceUnavailableException(`The core banking adapter "${this.name}" is not available yet`);
  }
}

export const cbsProvider = {
  provide: CBS_ADAPTER,
  useFactory: (): CbsAdapter => (config.cbsAdapter === 'mock' ? new MockCbsAdapter() : new NotConfiguredAdapter(config.cbsAdapter)),
};
