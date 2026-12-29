import { Component, input } from '@angular/core';
import type { RewardPreviewDto } from '../../models/adventure.model';
import { RewardIcon } from '../reward-icon/reward-icon';

@Component({
  selector: 'app-reward-preview',
  imports: [RewardIcon],
  templateUrl: './reward-preview.html',
  styleUrl: './reward-preview.scss',
})
export class RewardPreview {
  readonly preview = input.required<RewardPreviewDto>();
  readonly pending = input(false);
}
