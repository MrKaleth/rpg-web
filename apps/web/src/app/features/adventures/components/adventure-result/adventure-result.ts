import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { AdventureRunResponseDto } from '../../models/adventure.model';
import { RewardIcon } from '../reward-icon/reward-icon';

@Component({
  selector: 'app-adventure-result',
  imports: [RouterLink, RewardIcon],
  templateUrl: './adventure-result.html',
  styleUrl: './adventure-result.scss',
})
export class AdventureResult {
  readonly run = input.required<AdventureRunResponseDto>();
}
