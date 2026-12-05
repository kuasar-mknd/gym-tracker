<?php

declare(strict_types=1);

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;

/**
 * @property int $id
 * @property int $supplement_id
 * @property int $user_id
 * @property int $quantity
 * @property \Illuminate\Support\Carbon $consumed_at
 * @property \Illuminate\Support\Carbon|null $created_at
 * @property \Illuminate\Support\Carbon|null $updated_at
 */
class SupplementLog extends Model
{
    /** @use HasFactory<\Database\Factories\SupplementLogFactory> */
    use HasFactory;

    #[\Override]
    protected $fillable = [
        'supplement_id',
        'user_id',
        'quantity',
        'consumed_at',
    ];

    #[\Override]
    protected function casts(): array
    {
        return [
            'quantity' => 'integer',
            'consumed_at' => 'datetime',
        ];
    }
}
