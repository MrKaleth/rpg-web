import { httpResource } from '@angular/common/http';
import { Component, computed } from '@angular/core';
import { RouterLink } from '@angular/router';

interface HealthResponse {
  status: string;
  engine?: { name: string };
}

@Component({
  selector: 'app-status',
  imports: [RouterLink],
  templateUrl: './status.html',
  styleUrl: './status.scss',
})
export class Status {
  protected readonly health = httpResource<HealthResponse>(() => '/api/health');
  protected readonly connected = computed(
    () => this.health.hasValue() && this.health.value()?.status === 'ok',
  );
  protected readonly engine = computed(() =>
    this.connected() ? this.health.value()?.engine?.name : undefined,
  );
}
