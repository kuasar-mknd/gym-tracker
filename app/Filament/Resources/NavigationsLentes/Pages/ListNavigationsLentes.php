<?php

declare(strict_types=1);

namespace App\Filament\Resources\NavigationsLentes\Pages;

use App\Filament\Resources\NavigationsLentes\NavigationLenteResource;
use Filament\Resources\Pages\ListRecords;

class ListNavigationsLentes extends ListRecords
{
    #[\Override]
    protected static string $resource = NavigationLenteResource::class;
}
