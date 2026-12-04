<?php

declare(strict_types=1);

namespace App\Filament\Resources\NavigationsLentes;

use App\Filament\Resources\NavigationsLentes\Pages\ListNavigationsLentes;
use App\Filament\Resources\NavigationsLentes\Tables\NavigationsLentesTable;
use App\Models\NavigationLente;
use BackedEnum;
use Filament\Resources\Resource;
use Filament\Support\Icons\Heroicon;
use Filament\Tables\Table;

/**
 * Les navigations que les pages ont jugées lentes, en lecture seule : ce que
 * le propriétaire mesurait à la main sur l'appareil, lu ici.
 */
class NavigationLenteResource extends Resource
{
    #[\Override]
    protected static ?string $model = NavigationLente::class;

    #[\Override]
    protected static ?string $slug = 'navigations-lentes';

    #[\Override]
    protected static ?string $modelLabel = 'Navigation lente';

    #[\Override]
    protected static ?string $pluralModelLabel = 'Navigations lentes';

    #[\Override]
    protected static ?string $navigationLabel = 'Navigations lentes';

    #[\Override]
    protected static string|BackedEnum|null $navigationIcon = Heroicon::OutlinedClock;

    #[\Override]
    protected static \UnitEnum|string|null $navigationGroup = 'Système';

    #[\Override]
    protected static ?int $navigationSort = 93;

    #[\Override]
    public static function table(Table $table): Table
    {
        return NavigationsLentesTable::configure($table);
    }

    #[\Override]
    public static function canCreate(): bool
    {
        return false;
    }

    #[\Override]
    public static function getPages(): array
    {
        return [
            'index' => ListNavigationsLentes::route('/'),
        ];
    }
}
