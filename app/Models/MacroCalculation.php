<?php

declare(strict_types=1);

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;

class MacroCalculation extends Model
{
    /** @use HasFactory<\Database\Factories\MacroCalculationFactory> */
    use HasFactory;

    #[\Override]
    protected $fillable = [
        'user_id',
        'gender',
        'age',
        'height',
        'weight',
        'activity_level',
        'goal',
        'tdee',
        'target_calories',
        'protein',
        'fat',
        'carbs',
    ];

    #[\Override]
    protected function casts(): array
    {
        return [
            'age' => 'integer',
            'height' => 'decimal:2',
            'weight' => 'decimal:2',
            'activity_level' => 'decimal:2',
            'tdee' => 'integer',
            'target_calories' => 'integer',
            'protein' => 'integer',
            'fat' => 'integer',
            'carbs' => 'integer',
        ];
    }
}
