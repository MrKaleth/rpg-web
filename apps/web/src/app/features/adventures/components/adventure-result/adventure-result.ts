import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { AdventureRunResponseDto } from '../../models/adventure.model';

@Component({
  selector: 'app-adventure-result',
  imports: [RouterLink],
  templateUrl: './adventure-result.html',
  styleUrl: './adventure-result.scss',
})
export class AdventureResult {
  readonly run = input.required<AdventureRunResponseDto>();
}
