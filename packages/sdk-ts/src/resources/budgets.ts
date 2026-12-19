import type { HttpClient } from '../http.js';
import type {
  AllocateBudgetParams,
  BudgetAllocation,
  BudgetTransactionsResponse,
  DebitBudgetParams,
  DebitBudgetResponse,
} from '../types.js';

export class BudgetsClient {
  readonly #http: HttpClient;

  constructor(http: HttpClient) {
    this.#http = http;
  }

  /** Allocate a spending budget for a grant. */
  allocate(params: AllocateBudgetParams): Promise<BudgetAllocation> {
    return this.#http.post<BudgetAllocation>('/v1/budget/allocate', params, { retry: false });
  }

  /**
   * Debit an amount from a grant's budget. An `Idempotency-Key` header is always
   * sent (generated if `idempotencyKey` is omitted) so a retry after a lost reply
   * is not applied twice by a server that supports the header.
   */
  debit(params: DebitBudgetParams): Promise<DebitBudgetResponse> {
    const { idempotencyKey, ...body } = params;
    const key = idempotencyKey ?? crypto.randomUUID();
    if (key.length < 16 || key.length > 256) {
      return Promise.reject(new RangeError('idempotencyKey must be between 16 and 256 characters'));
    }
    // The same header is reused by the client's automatic retries.
    return this.#http.post<DebitBudgetResponse>('/v1/budget/debit', body, {
      headers: { 'Idempotency-Key': key },
    });
  }

  /** Get the current budget balance for a grant. */
  balance(grantId: string): Promise<BudgetAllocation> {
    return this.#http.get<BudgetAllocation>(`/v1/budget/balance/${encodeURIComponent(grantId)}`);
  }

  /** List budget transactions for a grant. */
  transactions(
    grantId: string,
    params?: { page?: number; pageSize?: number },
  ): Promise<BudgetTransactionsResponse> {
    const query = new URLSearchParams();
    if (params?.page !== undefined) query.set('page', String(params.page));
    if (params?.pageSize !== undefined) query.set('pageSize', String(params.pageSize));
    const qs = query.toString();
    return this.#http.get<BudgetTransactionsResponse>(
      `/v1/budget/transactions/${encodeURIComponent(grantId)}${qs ? `?${qs}` : ''}`,
    );
  }

  /** List all budget allocations for the developer account. */
  allocations(): Promise<{ allocations: BudgetAllocation[] }> {
    return this.#http.get<{ allocations: BudgetAllocation[] }>('/v1/budget/allocations');
  }
}
