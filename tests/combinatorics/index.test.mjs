/* The Combinatorics section index, through the shared index check. */
import { checkIndex } from './check-index.mjs';

export default checkIndex('combinatorics',
    ['counting-principle', 'permutations', 'combinations', 'pascals-triangle', 'binomial-theorem', 'stars-and-bars', 'inclusion-exclusion', 'pigeonhole-principle'], {
        'Generating Permutations': '/recursion/permutations',
        'Generating Subsets': '/recursion/subsets-power-set',
        'Factorial (Recursion)': '/recursion/factorial',
    });
