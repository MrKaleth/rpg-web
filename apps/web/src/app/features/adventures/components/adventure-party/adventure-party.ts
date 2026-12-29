import { Component, computed, input } from '@angular/core';
import { classPresentation } from '../../../../shared/class-presentation';
import { ResourceCounter } from '../../../combat/components/resource-counter/resource-counter';
import { resourcesOf } from '../../../combat/resource-presentation';
import type { AdventureRunResponseDto } from '../../models/adventure.model';

@Component({
  selector: 'app-adventure-party',
  imports: [ResourceCounter],
  templateUrl: './adventure-party.html',
  styleUrl: './adventure-party.scss',
})
export class AdventureParty {
  readonly party = input.required<AdventureRunResponseDto['party']>();
  protected readonly members = computed(() =>
    this.party().map((member) => ({
      member,
      role: classPresentation(member.classId),
      resources: resourcesOf(member),
    })),
  );
}
