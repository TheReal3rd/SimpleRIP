local numPrimes = 10

local primes = {}

-- Create the range.
for x = numPrimes, 1, -1 do
    if x <= 1 then
        break
    end

    local isPrime = true
    local xSQRT = math.sqrt(x) + 1
    for i, 2, xSQRT, 1 do
        if x % i == 0 then
            isPrime = false
        
        end
    end

end

--[[ TODO
for x in range(primeRange, 0, -1):
    if x <= 1:
        break
                
    isPrime = True
    for i in range(2, int(math.sqrt(x)) + 1):
        if x % i == 0:
            isPrime = False
            continue

end = time.time()
print(f"Traditional - Execution time: {end - start:.4f} seconds")
 

]]

