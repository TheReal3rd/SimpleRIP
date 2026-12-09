-- Wow... Lua has no loop continue...

local numPrimes = 10

local function isPrime(n)
    if n <= 1 then return false end
    if n <= 3 then return true end
    if n % 2 == 0 or n % 3 == 0 then return false end

    local limit = math.sqrt(n)
    for i = 5, limit, 6 do
        if n % i == 0 or n % (i + 2) == 0 then
            return false
        end
    end
    return true
end

local function getPrimesInRange(start, finish)
    local primes = {}

    for i = start, finish do
        if isPrime(i) then
            table.insert(primes, i)
        end
    end
    return primes
end

local primes = getPrimesInRange(1, 10)
print("Primes: " .. table.concat(primes, ", ")) -- Good example for a array being printed to console.
