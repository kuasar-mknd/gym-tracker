<?php

declare(strict_types=1);

namespace App\Filament\Resources\NavigationsLentes\Tables;

use App\Models\NavigationLente;
use App\Support\PagesConnues;
use Filament\Tables\Columns\IconColumn;
use Filament\Tables\Columns\TextColumn;
use Filament\Tables\Filters\SelectFilter;
use Filament\Tables\Filters\TernaryFilter;
use Filament\Tables\Table;
use Illuminate\Database\Eloquent\Builder;

class NavigationsLentesTable
{
    /** Les seuils que propose le filtre, en millisecondes. */
    public const array SEUILS = [2_000 => '2 s et plus', 3_000 => '3 s et plus', 5_000 => '5 s et plus', 10_000 => '10 s et plus'];

    /**
     * Une ligne est une navigation que la page a jugée lente
     * (`NavigationLente::SEUIL_EN_MS`), une fois par page et par document :
     * la liste le dit, pour qu'on ne lise pas son nombre de lignes comme
     * celui des navigations lentes. Les phases sont celles que la page a
     * mesurées, vides quand elle n'a pu les lire.
     */
    public static function configure(Table $table): Table
    {
        return $table
            ->description('Une navigation de plus d’une seconde, une fois par page et par document ouvert. Les phases vides n’ont pas pu être mesurées.')
            ->defaultSort('created_at', 'desc')
            ->columns([
                TextColumn::make('created_at')->label('Date')->dateTime('d.m.Y H:i')->sortable(),
                TextColumn::make('origine')->label('Origine')->placeholder('—'),
                TextColumn::make('destination')->label('Destination')->searchable(),
                TextColumn::make('duree_ms')->label('Durée')->numeric()->suffix(' ms')->sortable(),
                TextColumn::make('attente_du_worker_ms')->label('Attente du worker')->numeric()->suffix(' ms')->placeholder('—')->sortable(),
                TextColumn::make('connexion_ms')->label('Connexion')->numeric()->suffix(' ms')->placeholder('—')->sortable(),
                TextColumn::make('reponse_du_serveur_ms')->label('Réponse du serveur')->numeric()->suffix(' ms')->placeholder('—')->sortable(),
                TextColumn::make('temps_du_serveur_ms')->label('Dont application')->numeric()->suffix(' ms')->placeholder('—')->toggleable(isToggledHiddenByDefault: true),
                TextColumn::make('avant_affichage_ms')->label('Avant affichage')->numeric()->suffix(' ms')->placeholder('—')->sortable(),
                TextColumn::make('peinture_ms')->label('Peinture')->numeric()->suffix(' ms')->placeholder('—')->sortable(),
                TextColumn::make('fichiers')->label('Fichiers')->numeric(),
                TextColumn::make('fichiers_ms')->label('Durée des fichiers')->numeric()->suffix(' ms')->placeholder('—')->toggleable(isToggledHiddenByDefault: true),
                IconColumn::make('premier_passage')->label('Premier passage')->boolean(),
                TextColumn::make('type')->label('Type')->badge()->toggleable(isToggledHiddenByDefault: true),
                IconColumn::make('seance_en_cours')->label('Séance en cours')->boolean()->toggleable(isToggledHiddenByDefault: true),
                IconColumn::make('worker_controle')->label('Worker actif')->boolean()->toggleable(isToggledHiddenByDefault: true),
                IconColumn::make('installee')->label('Application installée')->boolean()->toggleable(isToggledHiddenByDefault: true),
                TextColumn::make('reseau')->label('Connexion réseau')->placeholder('—')->toggleable(isToggledHiddenByDefault: true),
                TextColumn::make('appareil')->label('Appareil')->placeholder('—'),
                TextColumn::make('user.name')->label('Compte')->placeholder('—')->toggleable(isToggledHiddenByDefault: true),
            ])
            ->filters([
                SelectFilter::make('destination')->label('Destination')->options(array_combine(PagesConnues::noms(), PagesConnues::noms())),
                SelectFilter::make('seuil')
                    ->label('Durée')
                    ->options(self::SEUILS)
                    ->query(static fn (Builder $query, array $data): Builder => is_numeric($data['value'] ?? null)
                        ? $query->where('duree_ms', '>=', (int) $data['value'])
                        : $query),
                SelectFilter::make('type')->label('Type')->options(array_combine(NavigationLente::TYPES, NavigationLente::TYPES)),
                TernaryFilter::make('premier_passage')->label('Premier passage'),
            ])
            ->recordActions([])
            ->toolbarActions([]);
    }
}
