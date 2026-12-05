<?php

declare(strict_types=1);

namespace App\Models;

use App\Enums\PersonalRecordType;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;

/**
 * @property int $id
 * @property int $user_id
 * @property int $exercise_id
 * @property PersonalRecordType $type
 * @property float $value
 * @property float|null $secondary_value
 * @property int|null $workout_id
 * @property int|null $set_id
 * @property \Illuminate\Support\Carbon|null $achieved_at
 * @property-read \App\Models\User $user
 * @property-read \App\Models\Exercise $exercise
 */
class PersonalRecord extends Model
{
    /** @use HasFactory<\Database\Factories\PersonalRecordFactory> */
    use HasFactory;

    #[\Override]
    protected $fillable = [
        'user_id',
        'exercise_id',
        'type',
        'value',
        'secondary_value',
        'workout_id',
        'set_id',
        'achieved_at',
    ];

    /**
     * @return \Illuminate\Database\Eloquent\Relations\BelongsTo<\App\Models\User, $this>
     */
    public function user(): \Illuminate\Database\Eloquent\Relations\BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    /**
     * @return \Illuminate\Database\Eloquent\Relations\BelongsTo<\App\Models\Exercise, $this>
     */
    public function exercise(): \Illuminate\Database\Eloquent\Relations\BelongsTo
    {
        return $this->belongsTo(Exercise::class);
    }

    #[\Override]
    protected function casts(): array
    {
        return [
            'type' => PersonalRecordType::class,
            'achieved_at' => 'datetime',
            'value' => 'decimal:2',
            'secondary_value' => 'decimal:2',
        ];
    }
}
