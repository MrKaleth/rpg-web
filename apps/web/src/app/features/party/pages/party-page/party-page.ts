import { Component, inject, OnInit } from '@angular/core';
import { RouterLink } from '@angular/router';
import { CharacterCard } from '../../components/character-card/character-card';
import { PartyStore, type PartyError } from '../../state/party.store';

@Component({
  selector: 'app-party-page',
  imports: [RouterLink, CharacterCard],
  providers: [PartyStore],
  host: { '(window:pageshow)': 'onPageShow($event)' },
  templateUrl: './party-page.html',
  styleUrl: './party-page.scss',
})
export class PartyPage implements OnInit {
  protected readonly store = inject(PartyStore);
  protected readonly messages: Record<PartyError, string> = {
    DEV_USER_NOT_FOUND:
      'No se encontró el usuario de desarrollo. Comprueba los datos iniciales y el usuario configurado.',
    PARTY_NOT_FOUND: 'Todavía no tienes un grupo de aventureros.',
    DEV_ACCESS_DISABLED: 'La consulta de grupo solo está disponible en desarrollo.',
    DATABASE_UNAVAILABLE: 'Los datos del grupo no están disponibles en este momento.',
    UNAVAILABLE: 'No se pudo cargar tu grupo. Comprueba la conexión e inténtalo de nuevo.',
  };

  ngOnInit(): void {
    this.store.loadParty();
  }

  protected onPageShow(event: PageTransitionEvent): void {
    // El historial del navegador puede restaurar el documento sin volver a activar la ruta.
    if (event.persisted) this.store.refresh();
  }
}
