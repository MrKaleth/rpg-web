import { Component, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { AdventureRunResponseDto } from '../../models/adventure.model';
import { AdventureParty } from '../adventure-party/adventure-party';
import { RewardPreview } from '../reward-preview/reward-preview';

@Component({
  selector: 'app-adventure-stage',
  imports: [AdventureParty, RouterLink, RewardPreview],
  templateUrl: './adventure-stage.html',
  styleUrl: './adventure-stage.scss',
})
export class AdventureStage {
  readonly run = input.required<AdventureRunResponseDto>();
  readonly ready = input.required<boolean>();
  readonly activity = input('');
  readonly continueRun = output<void>();
  readonly abandon = output<void>();
}
